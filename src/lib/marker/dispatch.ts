import sql from "@/database/pgsql";
import logger from "@/lib/logger";
import {
  markerDispatchEnabled,
  markerSignedUrlTtlSeconds,
  positiveIntEnv,
  runpodConfigured,
} from "@/lib/marker/config";
import { MarkerDispatchRejectedError, MarkerWorkerNotReadyError } from "@/lib/marker/errors";
import {
  completeWithResult,
  markAwaitingResult,
  markerJobIds,
  recordAmbiguousDispatchOutcome,
  recordTerminalDispatchFailure,
  requeueUnstartedDispatch,
  type MarkerJobRow,
} from "@/lib/marker/job-state";
import { dispatchToProvider, runpodConfig, type ProviderResult } from "@/lib/marker/providers";
import { cancelRunPodJob, getRunPodJobStatus } from "@/lib/marker/runpod";
import type { ObjectMetadata } from "@/lib/storage/base";
import { getStorageProvider } from "@/lib/storage/init";

function maxDispatchAttempts(): number {
  // An application-originated GPU call has an ambiguous external boundary:
  // after a timeout the worker may still be running. Do not make this an
  // operator-tunable retry count. The second attempt is only for a job no
  // worker was given in time, any other outcome probes the output object.
  return 2;
}

function resultWaitSeconds(job: MarkerJobRow): number {
  // Vast cannot say what became of one job, so wait as long as any conversion
  // may run. the longest real one took 849 s of this
  if (job.provider === "vast") return positiveIntEnv("VAST_MARKER_WORKER_TIMEOUT_MS", 15 * 60 * 1_000) / 1_000;
  // An HTTP timeout is ambiguous: the GPU may still be converting and will
  // upload its stable result after the caller has given up. Favor one paid
  // execution over automatic redispatch; an absent result becomes an explicit
  // terminal failure after this observation window.
  // the upload deadline below usually ends observation first: no result can
  // arrive once the signed result URL has expired
  return positiveIntEnv("MARKER_RESULT_GRACE_SECONDS", 12 * 60 * 60);
}

// once the signed result PUT URL has expired no worker can still deliver a
// result, and waiting longer only keeps the owning import open. the margin
// covers clock skew and an upload that began just before expiry. rows signed
// before result_url_expires_at existed fall back to started_at plus the TTL
function resultUploadDeadlineMs(job: MarkerJobRow): number | null {
  const marginMs = 5 * 60 * 1_000;
  if (job.result_url_expires_at !== null) {
    const expiresAt = new Date(job.result_url_expires_at).getTime();
    if (Number.isFinite(expiresAt)) return expiresAt + marginMs;
  }
  if (job.started_at === null) return null;
  const startedAt = new Date(job.started_at).getTime();
  if (!Number.isFinite(startedAt)) return null;
  return startedAt + markerSignedUrlTtlSeconds() * 1_000 + marginMs;
}

async function observeRunPodStatus(job: MarkerJobRow): Promise<string | null> {
  if (
    job.provider !== "runpod" ||
    !job.provider_job_id ||
    !runpodConfigured()
  ) {
    return null;
  }
  try {
    const status = await getRunPodJobStatus(
      job.provider_job_id,
      runpodConfig(job.callback_id),
    );
    if (Object.keys(status.metrics).length > 0) {
      await sql`
        UPDATE app.marker_jobs
        SET provider_metrics = COALESCE(provider_metrics, '{}'::jsonb)
            || ${JSON.stringify(status.metrics)}::text::jsonb
        WHERE callback_id = ${job.callback_id}::uuid
          AND status = 'awaiting_result'
      `;
    }
    return status.status ?? null;
  } catch (error) {
    // A provider status probe is advisory. The immutable result object remains
    // authoritative and a transient GET failure must never cause redispatch.
    logger.warn("marker provider status probe failed", { ...markerJobIds(job), error });
    return null;
  }
}

async function cancelAbandonedRunPodJob(job: MarkerJobRow): Promise<void> {
  if (job.provider !== "runpod" || !job.provider_job_id || !runpodConfigured()) {
    return;
  }
  try {
    await cancelRunPodJob(job.provider_job_id, runpodConfig(job.callback_id));
  } catch (error) {
    // best effort: the row still fails and any late result is ignored
    logger.warn("runpod marker cancel failed", { error });
  }
}

export async function dispatchMarkerJob(callbackId: string): Promise<void> {
  const [existing] = (await sql`
    SELECT * FROM app.marker_jobs
    WHERE callback_id = ${callbackId}::uuid
    LIMIT 1
  `) as MarkerJobRow[];
  // A note deletion cascades its Marker row. A delayed at-least-once queue
  // delivery for that row is already complete and should be acknowledged.
  if (!existing) return;
  if (
    ["completed", "failed", "invalid_result", "cancelled"].includes(
      existing.status,
    )
  ) {
    return;
  }
  // A lost/ambiguous response may still correspond to an active GPU worker.
  // Poll only the immutable result object during the grace window; never send
  // a second paid conversion for this durable callback ID.
  if (existing.status === "awaiting_result") {
    const storage = getStorageProvider();
    let result:
      | Pick<ObjectMetadata, "meta" | "contentType" | "contentLength">
      | undefined;
    try {
      result = await storage.getObjectMeta(existing.result_key);
    } catch (error) {
      logger.warn("marker result probe failed", { ...markerJobIds(existing), error });
      return;
    }
    if (result !== undefined) {
      await completeWithResult(existing, existing.provider_job_id, null);
      return;
    }
    const providerStatus = await observeRunPodStatus(existing);
    if (
      providerStatus === "FAILED" ||
      providerStatus === "CANCELLED" ||
      providerStatus === "TIMED_OUT"
    ) {
      await recordTerminalDispatchFailure(
        existing,
        "provider reported failure",
        new Error(`RunPod job ${existing.provider_job_id ?? "unknown"} ${providerStatus.toLowerCase()}`),
      );
      return;
    }
    const updatedAt = new Date(existing.updated_at).getTime();
    if (
      Number.isFinite(updatedAt) &&
      Date.now() - updatedAt >= resultWaitSeconds(existing) * 1_000
    ) {
      // cancel first: a job still queued at RunPod would otherwise be paid
      // for and its upload ignored. cancelling an already finished job is a
      // no-op, so losing the transition below to a late webhook is harmless
      await cancelAbandonedRunPodJob(existing);
      await recordTerminalDispatchFailure(
        existing,
        "waiting for result",
        new Error(existing.error ??
          `Marker result was not observed within ${resultWaitSeconds(existing)} seconds`),
      );
      return;
    }
    const uploadDeadline = resultUploadDeadlineMs(existing);
    if (uploadDeadline !== null && Date.now() >= uploadDeadline) {
      await cancelAbandonedRunPodJob(existing);
      await recordTerminalDispatchFailure(
        existing,
        "waiting for result",
        new Error(existing.error ??
          "Marker result was not delivered before its upload URL expired"),
      );
    }
    return;
  }

  // Legacy automatic-retry rows are ambiguous too. Convert them to the safe
  // observation state rather than issuing a second GPU call after an upgrade.
  if (existing.status === "dispatch_retry") {
    await sql`
      UPDATE app.marker_jobs
      SET status = 'awaiting_result', updated_at = NOW()
      WHERE callback_id = ${callbackId}::uuid
        AND status = 'dispatch_retry'
        AND dispatch_attempts = ${existing.dispatch_attempts}
    `;
    return;
  }
  if (!markerDispatchEnabled()) {
    await sql`
      UPDATE app.marker_jobs
      SET status = 'dispatch_paused', updated_at = NOW()
      WHERE callback_id = ${callbackId}::uuid
        AND status IN ('dispatch_queued', 'dispatch_paused', 'enqueue_failed', 'recovering')
    `;
    return;
  }

  const storage = getStorageProvider();

  const maxAttempts = maxDispatchAttempts();
  const [job] = (await sql`
    UPDATE app.marker_jobs
    SET status = 'dispatching',
        dispatch_attempts = CASE
          WHEN dispatch_attempts < ${maxAttempts}
            THEN dispatch_attempts + 1
          ELSE dispatch_attempts
        END,
        started_at = COALESCE(started_at, NOW()),
        updated_at = NOW()
    WHERE callback_id = ${callbackId}::uuid
      AND status IN (
        'dispatch_queued', 'dispatch_paused',
        'enqueue_failed', 'recovering'
      )
    RETURNING *
  `) as MarkerJobRow[];
  if (!job) return;

  // A previous attempt may already have paid for the conversion, so always
  // prefer an existing result object over dispatching again.
  let result:
    | Pick<ObjectMetadata, "meta" | "contentType" | "contentLength">
    | undefined;
  try {
    result = await storage.getObjectMeta(job.result_key);
  } catch (error) {
    await recordAmbiguousDispatchOutcome(job, error);
    return;
  }
  if (result !== undefined) {
    await completeWithResult(job, job.provider_job_id, null);
    return;
  }

  // `existing` holds the pre-claim count, so the cap is checked against
  // attempts that already ran rather than the one just claimed.
  if (existing.dispatch_attempts >= maxAttempts) {
    await recordTerminalDispatchFailure(
      job,
      "dispatch attempts exhausted",
      new Error(job.error ?? `Marker dispatch exhausted ${maxAttempts} attempt(s)`),
    );
    return;
  }

  let dispatched: ProviderResult;
  try {
    // record the expiry of the URLs about to be signed so observation stops
    // when they do, even if the configured TTL changes in the meantime
    const ttlSeconds = markerSignedUrlTtlSeconds();
    const [stillOwned] = await sql`
      UPDATE app.marker_jobs
      SET result_url_expires_at = NOW() + make_interval(secs => ${ttlSeconds})
      WHERE callback_id = ${job.callback_id}::uuid
        AND status = 'dispatching'
        AND dispatch_attempts = ${job.dispatch_attempts}
      RETURNING callback_id
    `;
    if (!stillOwned) return;
    dispatched = await dispatchToProvider(storage, job, ttlSeconds);
  } catch (error) {
    if (error instanceof MarkerWorkerNotReadyError && job.dispatch_attempts < maxAttempts) {
      await requeueUnstartedDispatch(job, error);
      return;
    }
    if (error instanceof MarkerDispatchRejectedError) {
      // fail now rather than observe for a result that cannot exist
      await recordTerminalDispatchFailure(job, "provider rejected dispatch", error);
      return;
    }
    await recordAmbiguousDispatchOutcome(job, error);
    return;
  }

  if (!dispatched.resultReady) {
    await markAwaitingResult(job, dispatched.providerJobId, dispatched.metrics);
    return;
  }

  await completeWithResult(
    job,
    dispatched.providerJobId,
    dispatched.metrics,
  );
}
