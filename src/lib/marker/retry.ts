import type postgres from "postgres";

import sql from "@/database/pgsql";
import { importProblem } from "@/lib/ingestion/import-problem";
import logger from "@/lib/logger";
import { enqueueCanvasJob, enqueueMarkerDispatchJob } from "@/lib/queue";
import { getStorageProvider } from "@/lib/storage/init";

interface FailedConversion {
  callback_id: string;
  result_key: string;
}

interface ExtractionRow {
  id: string;
  status: string;
  error: string | null;
  s3_key: string;
  mime_type: string | null;
  title: string;
  from_canvas: boolean;
}

/** Canvas files retry through their import, and some files fail the same way every time */
export function canRetryExtraction(job: { status: string; error: string | null; from_canvas: boolean }): boolean {
  return job.status === "failed" && !job.from_canvas && importProblem(job.error) === null;
}

// whoever moves the row out of `failed` owns the retry, so two presses or a
// press and a late result never both go ahead
async function claimFailed(tx: postgres.TransactionSql, noteId: string, userId: string): Promise<boolean> {
  const rows = await tx`
    UPDATE app.ingestion_jobs
    SET status = 'pending', error = NULL, updated_at = NOW()
    WHERE note_id = ${noteId}::uuid AND user_id = ${userId}::uuid AND status = 'failed'
    RETURNING id
  `;
  return rows.length > 0;
}

// result observation finds the stored object and completes it without a GPU call
async function reopen(tx: postgres.TransactionSql, callbackId: string): Promise<void> {
  await tx`
    UPDATE app.marker_jobs
    SET status = 'awaiting_result', error = NULL, completion_attempts = 0, completed_at = NULL, updated_at = NOW()
    WHERE callback_id = ${callbackId}::uuid AND status = 'failed'
  `;
}

const hasResult = async (job: FailedConversion) =>
  (await getStorageProvider().getObjectMeta(job.result_key)) !== undefined;

/** Convert a failed upload again, on its own note and stored file. */
export async function retryFailedExtraction(
  noteId: string,
  userId: string,
): Promise<"queued" | "active" | "unavailable"> {
  const [job] = await sql<ExtractionRow[]>`
    SELECT job.id, job.status, job.error, job.s3_key, job.mime_type, note.title,
      EXISTS (SELECT 1 FROM app.canvas_imports i WHERE i.note_id = job.note_id) AS from_canvas
    FROM app.ingestion_jobs job
    JOIN app.notes note ON note.note_id = job.note_id AND note.user_id = job.user_id
    WHERE job.note_id = ${noteId}::uuid AND job.user_id = ${userId}::uuid AND note.deleted_at IS NULL
    ORDER BY job.created_at DESC
    LIMIT 1
  `;
  if (job?.status === "pending" || job?.status === "processing") return "active";
  if (!job || !canRetryExtraction(job)) return "unavailable";
  if (!(await sql.begin((tx) => claimFailed(tx, noteId, userId)))) return "active";

  try {
    // an earlier conversion may have been paid for and arrived after all
    const earlier = await sql<FailedConversion[]>`
      SELECT callback_id, result_key FROM app.marker_jobs
      WHERE note_id = ${noteId}::uuid AND user_id = ${userId}::uuid AND status = 'failed'
      ORDER BY created_at DESC
    `;
    for (const conversion of earlier) {
      if (!(await hasResult(conversion))) continue;
      await sql.begin((tx) => reopen(tx, conversion.callback_id));
      await enqueueMarkerDispatchJob(conversion.callback_id);
      return "queued";
    }
    await enqueueCanvasJob("extract", {
      noteId,
      userId,
      s3Key: job.s3_key,
      mimeType: job.mime_type ?? "application/octet-stream",
      filename: job.title,
    });
    return "queued";
  } catch (error) {
    await sql`
      UPDATE app.ingestion_jobs
      SET status = 'failed', error = 'Failed to queue extraction', updated_at = NOW()
      WHERE id = ${job.id}::uuid AND status = 'pending'
    `;
    throw error;
  }
}

/** Use a result that landed after the student was told the conversion failed. */
export async function recoverLateResults(limit: number): Promise<number> {
  const rows = await sql<(FailedConversion & { note_id: string; user_id: string })[]>`
    SELECT marker.callback_id, marker.result_key, marker.note_id, marker.user_id
    FROM app.marker_jobs marker
    JOIN app.ingestion_jobs job
      ON job.note_id = marker.note_id AND job.user_id = marker.user_id AND job.status = 'failed'
    JOIN app.notes note ON note.note_id = marker.note_id AND note.deleted_at IS NULL
    WHERE marker.status = 'failed' AND marker.provider = 'vast'
      AND marker.canvas_job_id IS NULL AND marker.completion_attempts = 0
      AND marker.result_url_expires_at > NOW() - INTERVAL '5 minutes'
      AND NOT EXISTS (SELECT 1 FROM app.canvas_imports i WHERE i.note_id = marker.note_id)
    ORDER BY marker.updated_at
    LIMIT ${limit}
  `;
  let used = 0;
  for (const row of rows) {
    try {
      if (!(await hasResult(row))) continue;
      const claimed = await sql.begin(async (tx) => {
        if (!(await claimFailed(tx, row.note_id, row.user_id))) return false;
        await reopen(tx, row.callback_id);
        return true;
      });
      if (!claimed) continue;
      await enqueueMarkerDispatchJob(row.callback_id);
      used += 1;
    } catch (error) {
      logger.warn("late marker result not used yet", { markerJobId: row.callback_id, noteId: row.note_id, error });
    }
  }
  return used;
}
