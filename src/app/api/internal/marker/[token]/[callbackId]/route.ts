import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import sql from "@/database/pgsql";
import {
  enqueueMarkerCompletionJob,
  enqueueMarkerFailureJob,
} from "@/lib/queue";
import { summarizeRunPodJobStatus } from "@/lib/marker/runpod";
import { isPlainObject } from "@/lib/marker/output";
import { withRequestTrace } from "@/lib/http/request-trace";
import logger from "@/lib/logger";
import { BodyTooLargeError, readBoundedBody } from "@/lib/http/bounded-body";

interface MarkerJobRow {
  provider: string | null;
  provider_job_id: string | null;
  runpod_job_id: string | null;
  status: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_WEBHOOK_BYTES = 1024 * 1024;

function tokenMatches(received: string): boolean {
  const expected = process.env.RUNPOD_MARKER_WEBHOOK_TOKEN ?? "";
  const left = Buffer.from(received);
  const right = Buffer.from(expected);
  return (
    left.length === right.length &&
    left.length > 0 &&
    timingSafeEqual(left, right)
  );
}

function providerError(value: unknown, fallback: string | null = null): string | null {
  if (typeof value !== "string" || !value.trim()) return fallback;
  return value.replace(/https?:\/\/\S+/gi, "[redacted-url]").slice(0, 1_000);
}

export const POST = withRequestTrace(async (
  request: Request,
  context: { params: Promise<{ token: string; callbackId: string }> },
) => {
  const { token, callbackId } = await context.params;
  if (!tokenMatches(token)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  if (!UUID_PATTERN.test(callbackId)) {
    return NextResponse.json({ error: "unknown callback" }, { status: 404 });
  }

  let webhook: unknown;
  try {
    const body = await readBoundedBody(request, MAX_WEBHOOK_BYTES);
    webhook = JSON.parse(new TextDecoder().decode(body));
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return NextResponse.json({ error: "webhook too large" }, { status: 413 });
    }
    return NextResponse.json({ error: "invalid webhook" }, { status: 400 });
  }
  if (!isPlainObject(webhook)) {
    return NextResponse.json({ error: "invalid webhook" }, { status: 400 });
  }
  const summary = summarizeRunPodJobStatus(webhook);
  if (!summary.status || (webhook.id !== undefined && !summary.id)) {
    return NextResponse.json({ error: "invalid webhook" }, { status: 400 });
  }
  const [job] = await sql<MarkerJobRow[]>`
    SELECT provider, provider_job_id, runpod_job_id, status
    FROM app.marker_jobs
    WHERE callback_id = ${callbackId}::uuid
    LIMIT 1
  `;
  if (!job) {
    return NextResponse.json({ error: "unknown callback" }, { status: 404 });
  }
  if (job.provider && job.provider !== "runpod") {
    return NextResponse.json({ error: "provider mismatch" }, { status: 409 });
  }
  const expectedJobId = job.provider_job_id ?? job.runpod_job_id;
  if (expectedJobId && expectedJobId !== summary.id) {
    return NextResponse.json({ error: "job mismatch" }, { status: 409 });
  }

  const status = summary.status;
  const completed = status === "COMPLETED";
  const output = webhook.output;
  const resultPending =
    completed &&
    output !== null &&
    typeof output === "object" &&
    "resultPending" in output &&
    output.resultPending === true;
  if (
    resultPending ||
    !["COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT"].includes(status)
  ) {
    // a lost CPU reply leaves the result key under observation even after RunPod exits
    await sql`
      UPDATE app.marker_jobs
      SET provider_metrics = COALESCE(provider_metrics, '{}'::jsonb)
          || ${JSON.stringify(summary.metrics)}::text::jsonb
      WHERE callback_id = ${callbackId}::uuid
        AND status NOT IN ('completed', 'failed', 'invalid_result', 'cancelled')
    `;
    return NextResponse.json({ accepted: true, terminal: false });
  }

  const error = completed
    ? null
    : providerError(
      webhook.error,
      `RunPod job ${summary.id ?? expectedJobId ?? "unknown"} ${status.toLowerCase()}`,
    );

  // only a row still waiting on RunPod may move. RunPod redelivers webhooks it
  // thinks failed, and the dispatcher's own result probe can get there first;
  // a replay must not reset a claimed completion or flip it to failure
  const transitioned = await sql`
    UPDATE app.marker_jobs
    SET status = ${completed ? "completion_queued" : "failure_queued"},
        provider_job_id = COALESCE(${summary.id ?? null}, provider_job_id),
        runpod_job_id = COALESCE(${summary.id ?? null}, runpod_job_id),
        provider_metrics = COALESCE(provider_metrics, '{}'::jsonb)
            || ${JSON.stringify(summary.metrics)}::text::jsonb,
        error = ${error},
        updated_at = NOW()
    WHERE callback_id = ${callbackId}::uuid
      AND status IN ('dispatching', 'awaiting_result', 'dispatch_retry')
    RETURNING callback_id
  `;
  if (transitioned.length === 0) {
    // already handled or cancelled; a 2xx stops RunPod redelivering it
    return NextResponse.json({ accepted: true, cancelled: job.status === "cancelled" });
  }
  if (!completed) {
    logger.error("marker conversion failed", {
      markerJobId: callbackId, provider: "runpod", stage: "provider reported failure",
      error: new Error(error ?? "Marker conversion failed"),
    });
  }
  try {
    if (completed) {
      await enqueueMarkerCompletionJob(callbackId);
    } else {
      await enqueueMarkerFailureJob(callbackId);
    }
  } catch (error) {
    logger.error("marker continuation enqueue failed", { markerJobId: callbackId, error });
    const message = providerError(
      error instanceof Error ? error.message : String(error),
      "Marker continuation queue is unavailable",
    );
    await sql`
      UPDATE app.marker_jobs
      SET status = ${
        completed ? "completion_enqueue_failed" : "failure_enqueue_failed"
      }, error = ${message}, updated_at = NOW()
      WHERE callback_id = ${callbackId}::uuid
        AND status IN ('completion_queued', 'failure_queued')
    `;
    return NextResponse.json({ error: "queue unavailable" }, { status: 503 });
  }
  return NextResponse.json({ accepted: true });
});
