import sql from "@/database/pgsql";
import logger from "@/lib/logger";
import type { MarkerServerlessProvider } from "@/lib/marker/config";
import type { RunPodJobMetrics } from "@/lib/marker/runpod";
import type { VastRequestMetrics } from "@/lib/marker/vast";
import { enqueueMarkerCompletionJob, enqueueMarkerFailureJob } from "@/lib/queue";

export type ProviderMetrics = VastRequestMetrics | RunPodJobMetrics;

export interface MarkerJobRow {
  callback_id: string;
  provider: MarkerServerlessProvider;
  provider_job_id: string | null;
  runpod_job_id: string | null;
  note_id: string;
  user_id: string;
  canvas_job_id: string | null;
  parent_folder_id: string | null;
  filename: string;
  mime_type: string;
  source_key: string;
  source_bytes: number | string | null;
  result_key: string;
  status: string;
  error: string | null;
  dispatch_attempts: number;
  completion_attempts: number;
  started_at: string | Date | null;
  result_url_expires_at: string | Date | null;
  updated_at: string | Date;
}

export function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/https?:\/\/\S+/gi, "[redacted-url]").slice(0, 1_000);
}

/** ids that lead from a conversion's log line back to its note and import */
export function markerJobIds(job: Pick<MarkerJobRow, "callback_id" | "note_id" | "canvas_job_id" | "provider">) {
  return { markerJobId: job.callback_id, noteId: job.note_id, jobId: job.canvas_job_id, provider: job.provider };
}

async function markResultReady(
  job: MarkerJobRow,
  providerJobId: string | null,
  metrics: ProviderMetrics | null,
): Promise<boolean> {
  const rows = await sql`
    UPDATE app.marker_jobs
    SET status = 'completion_queued',
        provider_job_id = COALESCE(${providerJobId}, provider_job_id),
        provider_metrics = COALESCE(
          ${metrics ? JSON.stringify(metrics) : null}::text::jsonb,
          provider_metrics
        ),
        completion_enqueued_at = NOW(),
        error = NULL,
        updated_at = NOW()
    WHERE callback_id = ${job.callback_id}::uuid
      AND status IN ('dispatching', 'awaiting_result')
      AND dispatch_attempts = ${job.dispatch_attempts}
    RETURNING callback_id
  `;
  // Cancellation can race an already-running external GPU request. The result
  // may still land in object storage, but never resurrect a cancelled import.
  if (rows.length === 0) return false;
  await enqueueMarkerCompletionJob(job.callback_id);
  return true;
}

// The result object is already durable at this point, so a failure to hand the
// job to the canvas queue must stay retryable rather than fail the conversion.
export async function completeWithResult(
  job: MarkerJobRow,
  providerJobId: string | null,
  metrics: ProviderMetrics | null,
): Promise<void> {
  try {
    await markResultReady(job, providerJobId, metrics);
  } catch (error) {
    await sql`
      UPDATE app.marker_jobs
      SET status = 'completion_enqueue_failed', error = ${errorMessage(error)}, updated_at = NOW()
      WHERE callback_id = ${job.callback_id}::uuid
        AND status = 'completion_queued'
        AND dispatch_attempts = ${job.dispatch_attempts}
    `;
    throw error;
  }
}

export async function markAwaitingResult(
  job: MarkerJobRow,
  providerJobId: string | null,
  metrics: ProviderMetrics,
): Promise<boolean> {
  const rows = await sql`
    UPDATE app.marker_jobs
    SET status = 'awaiting_result',
        provider_job_id = COALESCE(${providerJobId}, provider_job_id),
        runpod_job_id = CASE
          WHEN provider = 'runpod' THEN COALESCE(${providerJobId}, runpod_job_id)
          ELSE runpod_job_id
        END,
        provider_metrics = COALESCE(
          ${JSON.stringify(metrics)}::text::jsonb,
          provider_metrics
        ),
        error = NULL,
        updated_at = NOW()
    WHERE callback_id = ${job.callback_id}::uuid
      AND status = 'dispatching'
      AND dispatch_attempts = ${job.dispatch_attempts}
    RETURNING callback_id
  `;
  return rows.length > 0;
}

export async function recordAmbiguousDispatchOutcome(
  job: MarkerJobRow,
  error: unknown,
): Promise<void> {
  const message = errorMessage(error);
  const rows = await sql`
    UPDATE app.marker_jobs
    SET status = 'awaiting_result', error = ${message}, updated_at = NOW()
    WHERE callback_id = ${job.callback_id}::uuid
      AND status = 'dispatching'
      AND dispatch_attempts = ${job.dispatch_attempts}
    RETURNING callback_id
  `;
  if (rows.length === 0) return;
  logger.warn("marker dispatch outcome unknown, watching for a result", { ...markerJobIds(job), error });
}

// the recovery loop sends the queued row again once this delivery has ended, as
// the queue drops a second message for a job that is still running
export async function requeueUnstartedDispatch(
  job: MarkerJobRow,
  error: Error,
): Promise<void> {
  const rows = await sql`
    UPDATE app.marker_jobs
    SET status = 'dispatch_queued', error = ${errorMessage(error)}, updated_at = NOW()
    WHERE callback_id = ${job.callback_id}::uuid
      AND status = 'dispatching'
      AND dispatch_attempts = ${job.dispatch_attempts}
    RETURNING callback_id
  `;
  if (rows.length === 0) return;
  logger.warn("marker worker was not ready, trying once more", { ...markerJobIds(job), error });
}

export async function recordTerminalDispatchFailure(
  job: MarkerJobRow,
  stage: string,
  cause: Error,
): Promise<void> {
  const message = errorMessage(cause);
  const rows = await sql`
    UPDATE app.marker_jobs
    SET status = 'failure_queued', error = ${message}, updated_at = NOW()
    WHERE callback_id = ${job.callback_id}::uuid
      AND status IN ('dispatching', 'dispatch_retry', 'awaiting_result')
      AND dispatch_attempts = ${job.dispatch_attempts}
    RETURNING callback_id
  `;
  if (rows.length === 0) return;
  logger.error("marker conversion failed", { ...markerJobIds(job), stage, error: cause });
  try {
    await enqueueMarkerFailureJob(job.callback_id);
  } catch (error) {
    await sql`
      UPDATE app.marker_jobs
      SET status = 'failure_enqueue_failed', error = ${message}, updated_at = NOW()
      WHERE callback_id = ${job.callback_id}::uuid
        AND status = 'failure_queued'
        AND dispatch_attempts = ${job.dispatch_attempts}
    `;
    // Leave a non-terminal state for the database recovery loop.
    throw new Error(
      `Marker failure notification enqueue failed: ${errorMessage(error)}`,
    );
  }
}
