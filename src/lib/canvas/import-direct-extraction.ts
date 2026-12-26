// direct uploads and extraction retries, outside the Canvas file pipeline
import {
  CanvasClaimLostError,
  withCanvasExecution,
  withCanvasPublication,
  CANVAS_CLAIM_SECONDS,
} from "./execution";
import sql from "../../database/pgsql";
import { enqueueCanvasJob, enqueueExtractRetryJob, getCanvasQueueAttemptLimit } from "../queue.ts";
import { getStorageProvider } from "../storage/init.ts";
import logger from "../logger.ts";
import { type ExtractionRetryMessage } from "./extraction-retry.ts";
import { checkAndCompleteJob } from "./import-extraction";
import {
  errorMessage,
  FILE_TIMEOUT_MS,
  globalFileLimiter,
  runRagPipeline,
} from "./import-status";

export interface ExtractionImportRow {
  id: string;
  claim_token: string;
  retry_attempts: number;
  job_id: string;
  imported_file_cache_id: string | null;
  source_s3_key: string | null;
}

export interface ExistingExtractionImportRow extends ExtractionImportRow {
  status: string;
}

export interface DirectExtractionMessage {
  noteId: string;
  userId: string;
  s3Key: string;
  mimeType: string;
  filename?: string | null;
}


const WORKER_STOPPED = "Extraction worker stopped responding";

/**
 * Requeue direct uploads left in `processing` by a worker that died. Only the
 * worker that claimed a row moves it on, so nothing else ever would. A row with
 * an unfinished Marker job belongs to Marker, which settles it either way.
 */
export async function recoverStuckDirectExtractions(limit = 50): Promise<number> {
  // one requeue per file. a file that kills the worker again fails instead of
  // taking the shared worker down every half hour
  const abandoned = await sql<{ note_id: string }[]>`
    UPDATE app.ingestion_jobs job
    SET status = 'failed', updated_at = NOW()
    WHERE job.status = 'processing'
      AND job.error = ${WORKER_STOPPED}
      AND job.updated_at < NOW() - INTERVAL '30 minutes'
      AND NOT EXISTS (
        SELECT 1 FROM app.marker_jobs marker
        WHERE marker.note_id = job.note_id
          AND marker.status NOT IN ('completed', 'failed', 'invalid_result', 'cancelled')
      )
    RETURNING job.note_id
  `;
  for (const { note_id: noteId } of abandoned) {
    logger.error("direct extraction abandoned: worker stopped twice on this file", { noteId });
  }
  // the pending branch picks up a requeue whose publish failed
  const rows = await sql<{
    id: string;
    note_id: string;
    user_id: string;
    s3_key: string;
    mime_type: string | null;
    title: string | null;
  }[]>`
    WITH stale AS (
      SELECT job.id FROM app.ingestion_jobs job
      JOIN app.notes note
        ON note.note_id = job.note_id AND note.user_id = job.user_id
       AND note.deleted_at IS NULL
      WHERE NOT EXISTS (
          SELECT 1 FROM app.marker_jobs marker
          WHERE marker.note_id = job.note_id
            AND marker.status NOT IN ('completed', 'failed', 'invalid_result', 'cancelled')
        )
        AND ((job.status = 'processing'
          AND job.error IS DISTINCT FROM ${WORKER_STOPPED}
          AND job.updated_at > NOW() - INTERVAL '24 hours'
          AND job.updated_at < NOW() - INTERVAL '30 minutes')
         OR (job.status = 'pending'
          AND job.error = ${WORKER_STOPPED}
          AND job.updated_at < NOW() - INTERVAL '5 minutes'))
      ORDER BY job.updated_at
      LIMIT ${limit}
      FOR UPDATE OF job SKIP LOCKED
    )
    UPDATE app.ingestion_jobs job
    SET status = 'pending', error = ${WORKER_STOPPED}, updated_at = NOW()
    FROM stale, app.notes note
    WHERE job.id = stale.id AND note.note_id = job.note_id
    RETURNING job.id, job.note_id, job.user_id, job.s3_key, job.mime_type, note.title
  `;
  let enqueued = 0;
  for (const row of rows) {
    try {
      await enqueueCanvasJob("extract", {
        noteId: row.note_id,
        userId: row.user_id,
        s3Key: row.s3_key,
        mimeType: row.mime_type ?? "application/octet-stream",
        // the upload names the companion from the title, so a retry must too
        ...(row.title ? { filename: row.title } : {}),
      }, {
        jobId: `extract-recover-${row.id}`,
        removeOnComplete: true,
        removeOnFail: true,
      });
      enqueued += 1;
    } catch (error) {
      logger.warn("direct extraction recovery enqueue failed", { noteId: row.note_id, error });
    }
  }
  return enqueued;
}

export async function processDirectExtraction(
  msg: DirectExtractionMessage,
  attempt = 0,
  maxAttempts = getCanvasQueueAttemptLimit(),
) {
  const { noteId, userId, s3Key, mimeType, filename } = msg;
  logger.info("direct extraction started");

  // Skip completed work when an at-least-once queue redelivers it.
  const [existing] = await sql`
    SELECT status FROM app.ingestion_jobs
    WHERE note_id = ${noteId}::uuid AND user_id = ${userId}::uuid
    ORDER BY created_at DESC LIMIT 1
  `;
  if (existing?.status === "done") {
    logger.info("direct extraction skipped: already extracted");
    return;
  }

  // the queue message is not the authority for which object to read. a rewritten
  // payload can name another student's key; only the row written at upload counts
  const claimed = await sql<{ id: string; s3_key: string; mime_type: string | null }[]>`
    UPDATE app.ingestion_jobs
    SET status = 'processing', updated_at = NOW()
    WHERE note_id = ${noteId}::uuid
      AND user_id = ${userId}::uuid
      AND s3_key = ${s3Key}
      AND status = 'pending'
      AND EXISTS (
        SELECT 1
        FROM app.notes n
        WHERE n.note_id = ${noteId}::uuid
          AND n.user_id = ${userId}::uuid
          AND n.deleted_at IS NULL
      )
    RETURNING id, s3_key, mime_type
  `;
  const job = claimed[0];
  if (!job) {
    logger.info("direct extraction skipped: note inactive");
    return;
  }
  const storedKey = job.s3_key;
  const storedMime = job.mime_type || mimeType;

  let buffer: Buffer | undefined;
  try {
    ({ buffer } = await getStorageProvider().getObjectAndMeta(storedKey));
  } catch (error) {
    const willRetry = attempt + 1 < maxAttempts;
    await sql`
      UPDATE app.ingestion_jobs
      SET status = ${willRetry ? "pending" : "failed"},
          error = 'Failed to read file from storage', updated_at = NOW()
      WHERE id = ANY(${claimed.map(({ id }) => id)}::uuid[])
        AND status = 'processing'
    `;
    if (willRetry) throw error;
    logger.error("direct extraction failed: storage read error", { error });
    return;
  }

  if (!buffer) {
    await sql`
      UPDATE app.ingestion_jobs
      SET status = 'failed', error = 'S3 object not found', updated_at = NOW()
      WHERE note_id = ${noteId}::uuid
        AND user_id = ${userId}::uuid
        AND status = 'processing'
    `;
    logger.error("direct extraction failed: storage object not found");
    return;
  }

  try {
    const [treeRow] = await sql`
      SELECT parent_id
      FROM app.tree_items
      WHERE user_id = ${userId}::uuid AND note_id = ${noteId}::uuid
      LIMIT 1
    `;
    const sourceParentId = treeRow?.parent_id ?? null;

    const result = await runRagPipeline(
      noteId,
      userId,
      sourceParentId,
      buffer,
      {
        filename: filename ?? storedKey.split("/").pop() ?? "document",
        mimeType: storedMime,
        s3Key: storedKey,
      },
    );
    if (!result) {
      await sql`
        UPDATE app.ingestion_jobs
        SET status = 'pending', error = 'Queued for extraction retry', updated_at = NOW()
        WHERE note_id = ${noteId}::uuid
          AND user_id = ${userId}::uuid
          AND status = 'processing'
      `;
      logger.info("direct extraction deferred: retry queued");
      return;
    }
    if (result.pendingMarker) {
      logger.info("direct extraction queued for marker");
      return;
    }

    const chunksStored = result.chunksStored ?? 0;
    await sql`
      UPDATE app.ingestion_jobs
      SET status = 'done', chunks_stored = ${chunksStored}, error = ${result.noText ?? null}, updated_at = NOW()
      WHERE note_id = ${noteId}::uuid
        AND user_id = ${userId}::uuid
        AND status = 'processing'
    `;
    logger.info("direct extraction completed", { chunkCount: chunksStored });
  } catch (error) {
    const message = errorMessage(error);
    await sql`
      UPDATE app.ingestion_jobs
      SET status = 'failed', error = ${message}, updated_at = NOW()
      WHERE note_id = ${noteId}::uuid
        AND user_id = ${userId}::uuid
        AND status = 'processing'
    `;
    logger.error("direct extraction failed", { error });
  }
}


async function storedExtractionKey(
  noteId: string,
  userId: string,
  known: string | null | undefined,
): Promise<string | null> {
  if (known) return known;
  const [owned] = await sql<{ s3_key: string | null }[]>`
    SELECT COALESCE(
      (SELECT j.s3_key FROM app.ingestion_jobs j
        WHERE j.note_id = ${noteId}::uuid AND j.user_id = ${userId}::uuid
          AND j.s3_key IS NOT NULL
        ORDER BY j.created_at DESC LIMIT 1),
      (SELECT n.s3_key FROM app.notes n
        WHERE n.note_id = ${noteId}::uuid AND n.user_id = ${userId}::uuid
          AND n.deleted_at IS NULL)
    ) AS s3_key
  `;
  return owned?.s3_key ?? null;
}

export async function processExtractionRetry(msg: ExtractionRetryMessage) {
  const {
    noteId,
    userId,
    s3Key,
    filename,
    mimeType,
    parentFolderId,
    attempt,
    importRecordId = null,
    jobId = null,
  } = msg;
  logger.info("extraction retry started");

  // A Canvas retry is bound to the file-row generation that produced it.
  // Messages without that identity are only retained for the independent
  // direct-extraction enrichment path; they must never claim a Canvas row.
  const [existingImport] = await sql<ExistingExtractionImportRow[]>`
    SELECT id, status, job_id, imported_file_cache_id, source_s3_key
    FROM app.canvas_imports
    WHERE note_id = ${noteId}::uuid
      AND user_id = ${userId}::uuid
      AND (${importRecordId ?? null}::uuid IS NULL OR id = ${importRecordId ?? null}::uuid)
    LIMIT 1
  `;
  let importRow: ExtractionImportRow | null = null;
  let resolvedKey: string | null = null;
  if (existingImport) {
    if (
      !importRecordId ||
      !jobId ||
      String(existingImport.id) !== String(importRecordId) ||
      String(existingImport.job_id) !== String(jobId)
    ) {
      logger.info("extraction retry ignored: unbound or stale");
      return;
    }
    resolvedKey = await storedExtractionKey(
      noteId,
      userId,
      existingImport.source_s3_key,
    );
    if (!resolvedKey || (s3Key && s3Key !== resolvedKey)) {
      logger.info("extraction retry ignored: object key does not match the stored file");
      return;
    }
    const [claimed] = await sql<ExtractionImportRow[]>`
      UPDATE app.canvas_imports AS imported
      SET status = 'indexing', error_message = NULL, updated_at = NOW(),
          claim_token = gen_random_uuid(), claim_expires_at = NOW() + ${CANVAS_CLAIM_SECONDS} * INTERVAL '1 second',
          retry_attempts = retry_attempts + 1
      WHERE imported.id = ${importRecordId}::uuid
        AND imported.note_id = ${noteId}::uuid
        AND imported.user_id = ${userId}::uuid
        AND imported.job_id = ${jobId}::uuid
        AND imported.status = 'pending_retry'
        AND imported.retry_seq = ${msg.retrySeq ?? null}
        AND imported.next_attempt_at <= NOW()
        AND imported.retry_attempts < 4
        AND EXISTS (
          SELECT 1
          FROM app.canvas_import_jobs AS canvas_job
          WHERE canvas_job.id = imported.job_id
            AND canvas_job.type = 'canvas'
            AND canvas_job.status IN ('discovering', 'processing')
        )
      RETURNING imported.id, imported.job_id, imported.imported_file_cache_id,
        imported.claim_token, imported.retry_attempts, imported.source_s3_key
    `;
    if (!claimed) {
      logger.info("extraction retry ignored: claimed or inactive");
      return;
    }
    importRow = claimed;
  } else if (importRecordId || jobId) {
    logger.info("extraction retry ignored: import missing");
    return;
  }

  if (!importRow) {
    resolvedKey = await storedExtractionKey(noteId, userId, null);
  }
  const sourceKey = importRow?.source_s3_key || resolvedKey;
  if (!sourceKey || (s3Key && s3Key !== sourceKey)) {
    logger.info("extraction retry ignored: object key does not match the stored file");
    return;
  }

  const run = async () => {
  try {
  const storage = getStorageProvider();
  const objectData = await storage.getObjectAndMeta(sourceKey);
  const buffer = objectData?.buffer;

  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error("Stored extraction source is missing or empty");
  }

    await globalFileLimiter(async () => {
      // Do not Promise.race against work that cannot be aborted: that would
      // acknowledge a timeout while the original indexing keeps mutating the
      // note in the background. Keep ownership until it exits naturally.
      const warning = setTimeout(() => {
        logger.warn("extraction retry exceeded supervision threshold", { stage: "extraction retry", durationMs: FILE_TIMEOUT_MS });
      }, FILE_TIMEOUT_MS);
      try {
        const result = await runRagPipeline(noteId, userId, parentFolderId, buffer, {
          filename,
          mimeType,
          s3Key: sourceKey,
          attempt: importRow?.retry_attempts ?? attempt,
          cacheId: importRow?.imported_file_cache_id,
          jobId: importRow?.job_id ?? null,
          importRecordId: importRow?.id ?? null,
        });

        if (result?.pendingMarker) {
          return;
        }
        if (result) {
          await withCanvasPublication(async () => {
          let completed = true;
          if (importRow) {
            const [finished] = await sql`
              UPDATE app.canvas_imports
              SET status = 'complete', note_id = ${result.noteId}::uuid,
                  error_message = ${result.noText ?? null}, updated_at = NOW()
              WHERE id = ${importRow.id}::uuid
                AND job_id = ${importRow.job_id}::uuid
                AND claim_token = ${importRow.claim_token}::uuid
          AND status = 'indexing'
              RETURNING id
            `;
            completed = Boolean(finished);
          }
          if (completed) {
            await sql`
              UPDATE app.ingestion_jobs
              SET status = 'done', chunks_stored = ${result.chunksStored ?? 0}, error = ${result.noText ?? null}, updated_at = NOW()
              WHERE note_id = ${noteId}::uuid AND user_id = ${userId}::uuid
                AND status <> 'cancelled'
            `;
          }
          });
        } else if (!importRow) {
          await sql`
            UPDATE app.ingestion_jobs
            SET status = 'pending', error = 'Queued for extraction retry', updated_at = NOW()
            WHERE note_id = ${noteId}::uuid AND user_id = ${userId}::uuid
              AND status <> 'cancelled'
          `;
        }
      } finally {
        clearTimeout(warning);
      }
    });
  } catch (error) {
    if (error instanceof CanvasClaimLostError) return;
    const message = errorMessage(error);

    try {
      await withCanvasPublication(async () => {
        if (importRow) {
          await sql`
            UPDATE app.canvas_imports
            SET status = 'error', retryable = TRUE, error_message = ${message},
                claim_token = NULL, claim_expires_at = NULL, updated_at = NOW()
            WHERE id = ${importRow.id}::uuid AND job_id = ${importRow.job_id}::uuid
              AND claim_token = ${importRow.claim_token}::uuid AND status = 'indexing'
          `;
        }
        await sql`
          UPDATE app.ingestion_jobs
          SET status = 'failed', error = ${message}, updated_at = NOW()
          WHERE note_id = ${noteId}::uuid AND user_id = ${userId}::uuid
            AND status NOT IN ('done', 'cancelled')
        `;
      });
    } catch (publicationError) {
      if (!(publicationError instanceof CanvasClaimLostError)) throw publicationError;
    }

    logger.error("extraction retry failed", { error });
  }
  };
  if (importRow) {
    await withCanvasExecution({ jobId: importRow.job_id, userId,
      importId: importRow.id, token: importRow.claim_token }, run);
    await checkAndCompleteJob(importRow.job_id, userId);
    return;
  }
  return run();
}

/**
 * Recover the narrow crash window after retry state commits but before its
 * queue message is published. Re-delivery is harmless because the consumer
 * compare-and-swaps `pending_retry` to `indexing` using this exact row/job.
 */
export async function recoverPendingExtractionRetries(limit: number = 50) {
  const rows = await sql`
    WITH candidates AS (
      SELECT
        imported.id,
        imported.note_id,
        imported.user_id,
        imported.job_id,
        imported.filename,
        imported.mime_type,
        imported.parent_folder_id, imported.retry_seq, imported.retry_attempts, imported.next_attempt_at,
        COALESCE(imported.source_s3_key, note.s3_key) AS s3_key
      FROM app.canvas_imports AS imported
      JOIN app.canvas_import_jobs AS canvas_job
        ON canvas_job.id = imported.job_id
      JOIN app.notes AS note
        ON note.note_id = imported.note_id
      WHERE imported.status = 'pending_retry'
        AND imported.next_attempt_at <= NOW()
        AND imported.retry_attempts < 4
        AND imported.updated_at < NOW() - INTERVAL '1 minute'
        AND canvas_job.type = 'canvas'
        AND canvas_job.status IN ('discovering', 'processing')
        AND COALESCE(imported.source_s3_key, note.s3_key) IS NOT NULL
      ORDER BY imported.updated_at
      LIMIT ${limit}
      FOR UPDATE OF imported SKIP LOCKED
    )
    UPDATE app.canvas_imports AS imported
    SET updated_at = NOW()
    FROM candidates
    WHERE imported.id = candidates.id
      AND imported.status = 'pending_retry'
    RETURNING
      imported.id AS import_record_id,
      imported.note_id,
      imported.user_id,
      imported.job_id,
      imported.filename,
      imported.mime_type,
      imported.parent_folder_id, imported.retry_seq, imported.retry_attempts, imported.next_attempt_at,
      candidates.s3_key
  `;

  let enqueued = 0;
  for (const row of rows) {
    try {
      await enqueueExtractRetryJob({
        noteId: row.note_id, userId: row.user_id, s3Key: row.s3_key,
        filename: row.filename, mimeType: row.mime_type, parentFolderId: row.parent_folder_id,
        attempt: row.retry_attempts + 1, retrySeq: row.retry_seq,
        importRecordId: row.import_record_id, jobId: row.job_id,
      }, Math.max(0, Math.ceil((new Date(row.next_attempt_at).getTime() - Date.now()) / 1000)));

      enqueued += 1;
    } catch (error) {
      logger.error("extraction retry recovery enqueue failed", { noteId: row.note_id, jobId: row.job_id, error });
    }
  }
  return enqueued;
}
