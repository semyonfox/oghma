import sql from "@/database/pgsql";
import logger from "@/lib/logger";
import { markerDispatchEnabled, positiveIntEnv } from "@/lib/marker/config";
import { errorMessage } from "@/lib/marker/job-state";
import { recoverLateResults } from "@/lib/marker/retry";
import {
  enqueueMarkerCompletionJob,
  enqueueMarkerDispatchJob,
  enqueueMarkerFailureJob,
} from "@/lib/queue";

function maxCompletionAttempts(): number {
  return positiveIntEnv("MARKER_COMPLETION_MAX_ATTEMPTS", 3);
}

export async function recoverMarkerDispatchJobs(limit = 50): Promise<number> {
  const mayDispatchNewWork = markerDispatchEnabled();
  const completionLimit = maxCompletionAttempts();
  // The kill switch prevents fresh paid submissions only. It must not strand a
  // job that was already submitted before an operator paused dispatch: that
  // row still needs immutable-result observation and completion/failure
  // recovery without issuing another provider request.
  const dispatchRows = mayDispatchNewWork
    ? ((await sql`
        WITH candidates AS (
          SELECT callback_id
          FROM app.marker_jobs
          WHERE status IN (
            'dispatch_queued', 'dispatch_paused', 'enqueue_failed', 'recovering'
          )
            AND updated_at < NOW() - INTERVAL '15 seconds'
          ORDER BY updated_at
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED
        )
        UPDATE app.marker_jobs jobs
        SET status = 'recovering', updated_at = NOW()
        FROM candidates
        WHERE jobs.callback_id = candidates.callback_id
        RETURNING jobs.callback_id
      `) as { callback_id: string }[])
    : [];

  for (const row of dispatchRows) {
    try {
      await enqueueMarkerDispatchJob(row.callback_id);
      await sql`
        UPDATE app.marker_jobs
        SET status = 'dispatch_queued', updated_at = NOW()
        WHERE callback_id = ${row.callback_id}::uuid
          AND status = 'recovering'
      `;
    } catch (error) {
      logger.error("marker dispatch enqueue failed", { markerJobId: row.callback_id, error });
      await sql`
        UPDATE app.marker_jobs
        SET status = 'enqueue_failed', error = ${errorMessage(error)}, updated_at = NOW()
        WHERE callback_id = ${row.callback_id}::uuid
          AND status = 'recovering'
      `;
    }
  }

  // A stale executing request might still be running remotely. Do not reset
  // it to a dispatchable state; switch to observation and let the immutable
  // result object decide the outcome.
  const staleDispatchRows = (await sql`
    WITH candidates AS (
      SELECT callback_id
      FROM app.marker_jobs
      WHERE status IN ('dispatching', 'dispatch_retry')
        AND updated_at < NOW() - INTERVAL '30 minutes'
      ORDER BY updated_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE app.marker_jobs jobs
    SET status = 'awaiting_result', updated_at = NOW()
    FROM candidates
    WHERE jobs.callback_id = candidates.callback_id
    RETURNING jobs.callback_id
  `) as { callback_id: string }[];

  // Probe ambiguous jobs on the worker cadence without mutating updated_at:
  // it remains the beginning of the grace window used to terminalize a result
  // that never appears.
  const awaitingRows = (await sql`
    SELECT callback_id
    FROM app.marker_jobs
    WHERE status = 'awaiting_result'
    ORDER BY updated_at
    LIMIT ${limit}
  `) as { callback_id: string }[];
  for (const row of [...staleDispatchRows, ...awaitingRows]) {
    try {
      await enqueueMarkerDispatchJob(row.callback_id);
    } catch (error) {
      // Preserve awaiting_result so a transient queue outage cannot turn an
      // ambiguous paid request into a fresh dispatch.
      logger.error("marker result probe enqueue failed", { markerJobId: row.callback_id, error });
    }
  }

  const lateResults = await recoverLateResults(limit);

  const completionRows = (await sql`
    WITH candidates AS (
      SELECT callback_id
      FROM app.marker_jobs
      WHERE (
        status IN (
          'completion_queued', 'completion_enqueue_failed', 'completion_retry'
        )
        AND updated_at < NOW() - INTERVAL '15 seconds'
      ) OR (
        status = 'completing'
        AND updated_at < NOW() - INTERVAL '30 minutes'
      ) OR (
        status IN ('failure_queued', 'failure_enqueue_failed', 'failing')
        AND updated_at < NOW() - INTERVAL '15 seconds'
      )
      ORDER BY updated_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE app.marker_jobs jobs
    SET status = CASE
      WHEN jobs.status IN ('failure_queued', 'failure_enqueue_failed', 'failing')
        THEN 'failure_queued'
      WHEN jobs.completion_attempts >= ${completionLimit}
        THEN 'failure_queued'
      ELSE 'completion_queued'
    END,
    error = CASE
      WHEN jobs.status NOT IN ('failure_queued', 'failure_enqueue_failed', 'failing')
        AND jobs.completion_attempts >= ${completionLimit}
        THEN COALESCE(
          jobs.error,
          ${`Marker completion exhausted ${completionLimit} attempt(s)`}
        )
      ELSE jobs.error
    END,
    updated_at = NOW()
    FROM candidates
    WHERE jobs.callback_id = candidates.callback_id
    RETURNING jobs.callback_id, jobs.status
  `) as { callback_id: string; status: string }[];

  for (const row of completionRows) {
    try {
      if (row.status === "failure_queued") {
        await enqueueMarkerFailureJob(row.callback_id);
      } else {
        await enqueueMarkerCompletionJob(row.callback_id);
      }
    } catch (error) {
      logger.error("marker continuation enqueue failed", { markerJobId: row.callback_id, error });
      const failedStatus =
        row.status === "failure_queued"
          ? "failure_enqueue_failed"
          : "completion_enqueue_failed";
      await sql`
        UPDATE app.marker_jobs
        SET status = ${failedStatus}, error = ${errorMessage(error)}, updated_at = NOW()
        WHERE callback_id = ${row.callback_id}::uuid
          AND status = ${row.status}
      `;
    }
  }
  return dispatchRows.length + staleDispatchRows.length + awaitingRows.length + lateResults + completionRows.length;
}
