import { assertCanvasExecution, currentCanvasExecution } from "../canvas/execution";
import { randomUUID } from "node:crypto";
import type postgres from "postgres";

import sql from "@/database/pgsql";
import {
  markerQueueEnabled,
  markerServerlessProvider,
  type MarkerServerlessProvider,
} from "@/lib/marker/config";
import logger from "@/lib/logger";
import { errorMessage } from "@/lib/marker/job-state";
import { lockUserTree } from "@/lib/notes/storage/lock-user-tree";
import { enqueueMarkerDispatchJob } from "@/lib/queue";

// existing callers import the env switches from here
export {
  markerQueueEnabled,
  markerServerlessProvider,
  processAllPdfsWithMarker,
} from "@/lib/marker/config";

export interface SubmitMarkerJobInput {
  sourceKey: string;
  sourceBytes?: number | null;
  noteId: string;
  userId: string;
  jobId?: string | null;
  filename: string;
  mimeType?: string | null;
  parentFolderId?: string | null;
  /** A system-owned cache source; never an editable user projection. */
  importedFileCacheId?: string | null;
}

export interface SubmittedMarkerJob {
  markerJobId: string;
  provider: MarkerServerlessProvider;
  resultKey: string;
}

/** Submission lost the Canvas cancellation race before any GPU work was sent. */
export class MarkerSubmissionCancelledError extends Error {
  constructor() {
    super("Canvas import is no longer active for Marker submission");
    this.name = "MarkerSubmissionCancelledError";
  }
}

export async function submitMarkerJob({
  sourceKey,
  sourceBytes,
  noteId,
  userId,
  jobId,
  filename,
  mimeType,
  parentFolderId,
  importedFileCacheId,
}: SubmitMarkerJobInput): Promise<SubmittedMarkerJob> {
  const provider = markerServerlessProvider();
  if (!provider || !markerQueueEnabled()) {
    throw new Error(
      "Marker serverless queue is incomplete; configure a provider, its endpoint credential, and STORAGE_PUBLIC_ENDPOINT",
    );
  }

  const importJobId = jobId ?? null;
  const marker = await sql.begin(async (tx: postgres.TransactionSql) => {
    const owner = currentCanvasExecution();
    if (owner) await assertCanvasExecution(tx, owner);
    if (!importJobId && !importedFileCacheId) {
      // direct uploads and vault files have no Canvas parent to fence deletion
      await lockUserTree(tx, userId);
      const [source] = await tx`
        SELECT note_id FROM app.notes
        WHERE note_id = ${noteId}::uuid AND user_id = ${userId}::uuid
          AND deleted_at IS NULL
        FOR SHARE
      `;
      if (!source) throw new MarkerSubmissionCancelledError();
    }
    // Match the cancellation lock order: Canvas job -> Marker row -> Canvas
    // import. If cancellation commits first, this transaction observes it and
    // exits without creating paid work; if this commits first, cancellation
    // sees and cancels the newly durable Marker row.
    if (importJobId) {
      const [activeJob] = await tx`
        SELECT id
        FROM app.canvas_import_jobs
        WHERE id = ${importJobId}::uuid
          AND user_id = ${userId}::uuid
          AND type = 'canvas'
          AND status IN ('discovering', 'processing')
        FOR UPDATE
      `;
      if (!activeJob) throw new MarkerSubmissionCancelledError();
    }

    const [activeMarker] = await tx`
      SELECT callback_id, provider, result_key, status
      FROM app.marker_jobs
      WHERE note_id = ${noteId}::uuid
        AND status NOT IN ('completed', 'failed', 'invalid_result', 'cancelled')
      FOR UPDATE
    `;
    if (activeMarker) {
      if (activeMarker.provider !== provider) {
        throw new Error(
          "An unfinished Marker job for another provider already owns this note; let it finish or cancel it before submitting a new job",
        );
      }
      return {
        callbackId: activeMarker.callback_id,
        provider: activeMarker.provider as MarkerServerlessProvider,
        resultKey: activeMarker.result_key,
        status: activeMarker.status,
        created: false,
      };
    }

    if (importJobId) {
      const [activeImport] = await tx`
        SELECT id
        FROM app.canvas_imports
        WHERE note_id = ${noteId}::uuid
          AND user_id = ${userId}::uuid
          AND job_id = ${importJobId}::uuid
          AND status IN ('downloading', 'processing', 'indexing', 'pending_marker')
        FOR UPDATE
      `;
      if (!activeImport) throw new MarkerSubmissionCancelledError();
    }

    const callbackId = randomUUID();
    const resultKey = `marker-results/${callbackId}.json`;
    const [inserted] = await tx`
      INSERT INTO app.marker_jobs (
        callback_id, provider, note_id, user_id, canvas_job_id, filename,
        mime_type, parent_folder_id, source_key, source_bytes, result_key, status,
        imported_file_cache_id
      ) VALUES (
        ${callbackId}::uuid, ${provider}, ${noteId}::uuid, ${userId}::uuid,
        ${importJobId}::uuid, ${filename},
        ${mimeType ?? "application/octet-stream"},
        ${parentFolderId ?? null}::uuid, ${sourceKey},
        ${sourceBytes ?? null}, ${resultKey}, 'dispatch_queued',
        ${importedFileCacheId ?? null}::uuid
      )
      ON CONFLICT (note_id)
        WHERE status NOT IN ('completed', 'failed', 'invalid_result', 'cancelled')
      DO NOTHING
      RETURNING callback_id, provider, result_key, status
    `;
    if (!inserted) {
      const [racedMarker] = await tx`
        SELECT callback_id, provider, result_key, status
        FROM app.marker_jobs
        WHERE note_id = ${noteId}::uuid
          AND status NOT IN ('completed', 'failed', 'invalid_result', 'cancelled')
        FOR UPDATE
      `;
      if (racedMarker) {
        if (racedMarker.provider !== provider) {
          throw new Error(
            "An unfinished Marker job for another provider already owns this note; let it finish or cancel it before submitting a new job",
          );
        }
        return {
          callbackId: racedMarker.callback_id,
          provider: racedMarker.provider as MarkerServerlessProvider,
          resultKey: racedMarker.result_key,
          status: racedMarker.status,
          created: false,
        };
      }
      throw new Error("Marker job insert was not retained");
    }

    // The durable state must commit before a queue consumer can submit GPU
    // work. This prevents a fast result from being overwritten as pending.
    if (!importedFileCacheId) {
      await tx`
        UPDATE app.canvas_imports
        SET status = 'pending_marker', error_message = NULL, updated_at = NOW()
        WHERE note_id = ${noteId}::uuid
          AND user_id = ${userId}::uuid
          AND (${importJobId}::uuid IS NULL OR job_id = ${importJobId}::uuid)
          AND status IN ('downloading', 'processing', 'indexing', 'pending_marker')
      `;
    }
    await tx`
      UPDATE app.ingestion_jobs
      SET status = 'pending', error = NULL, updated_at = NOW()
      WHERE note_id = ${noteId}::uuid AND user_id = ${userId}::uuid
        AND status NOT IN ('done', 'cancelled')
    `;
    return {
      callbackId: inserted.callback_id,
      provider: inserted.provider as MarkerServerlessProvider,
      resultKey: inserted.result_key,
      status: inserted.status,
      created: true,
    };
  });

  if (
    marker.created ||
    ["dispatch_queued", "enqueue_failed", "dispatch_retry", "dispatch_paused"].includes(
      marker.status,
    )
  ) {
    try {
      await enqueueMarkerDispatchJob(marker.callbackId);
    } catch (error) {
      const message = errorMessage(error);
      logger.warn("marker dispatch enqueue failed, recovery will retry", { noteId, jobId, markerJobId: marker.callbackId, error });
      await sql`
        UPDATE app.marker_jobs
        SET status = 'enqueue_failed', error = ${message}, updated_at = NOW()
        WHERE callback_id = ${marker.callbackId}::uuid
          AND status IN ('dispatch_queued', 'enqueue_failed')
      `;
      // The database poller will recover enqueue_failed jobs. Do not fall
      // back to a generic extraction retry after the Marker state is durable.
    }
  }

  return {
    markerJobId: marker.callbackId,
    provider: marker.provider,
    resultKey: marker.resultKey,
  };
}
