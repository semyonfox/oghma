import {
  envFlag,
  isHttpsUrlWithoutCredentials,
  markerSignedUrlTtlSeconds,
  positiveIntEnv,
  runpodConfigured,
  vastConfigured,
} from "@/lib/marker/config";
import { MarkerDispatchRejectedError } from "@/lib/marker/errors";
import { errorMessage, type MarkerJobRow, type ProviderMetrics } from "@/lib/marker/job-state";
import { submitRunPodJob, type RunPodServerlessConfig } from "@/lib/marker/runpod";
import { requestVastEndpoint, vastWorkloadCost } from "@/lib/marker/vast";
import type { StoreS3 } from "@/lib/storage/s3";

function runpodWebhookUrl(callbackId: string): string {
  const token = process.env.RUNPOD_MARKER_WEBHOOK_TOKEN?.trim();
  const base = process.env.RUNPOD_MARKER_WEBHOOK_BASE_URL?.trim();
  if (!token || !base || !isHttpsUrlWithoutCredentials(base)) {
    throw new MarkerDispatchRejectedError("RunPod webhook is not configured");
  }
  return new URL(
    `/api/internal/marker/${encodeURIComponent(token)}/${encodeURIComponent(callbackId)}`,
    base,
  ).toString();
}

export function runpodConfig(callbackId: string): RunPodServerlessConfig {
  if (!runpodConfigured()) {
    throw new MarkerDispatchRejectedError("RunPod Marker is not configured");
  }
  return {
    endpointId: process.env.RUNPOD_MARKER_ENDPOINT_ID?.trim() ?? "",
    apiKey: process.env.RUNPOD_API_KEY?.trim() ?? "",
    webhookUrl: runpodWebhookUrl(callbackId),
    executionTimeoutMs: positiveIntEnv(
      "RUNPOD_MARKER_EXECUTION_TIMEOUT_MS",
      30 * 60 * 1_000,
    ),
    // a job still queued after its signed URLs expire can only fail, after
    // paying for a cold start, so never let RunPod keep it longer than that
    ttlSeconds: Math.min(
      positiveIntEnv("RUNPOD_MARKER_JOB_TTL_SECONDS", 12 * 60 * 60),
      markerSignedUrlTtlSeconds(),
    ),
    requestTimeoutMs: positiveIntEnv("RUNPOD_MARKER_REQUEST_TIMEOUT_MS", 10_000),
    statusTimeoutMs: positiveIntEnv("RUNPOD_MARKER_STATUS_TIMEOUT_MS", 10_000),
  };
}

function markerOptions(): Record<string, unknown> {
  const mode = process.env.MARKER_MODE ?? "vllm";
  return {
    outputFormat: "markdown",
    mode,
    // the other modes join a paragraph that runs over a page, and page marks
    // would split it and lose its hyphen. vllm reads each page on its own
    paginateOutput: mode === "vllm",
    pageRange: process.env.MARKER_PAGE_RANGE?.trim() || null,
    ocrFallbackPolicy: process.env.MARKER_OCR_FALLBACK_POLICY ?? "auto",
    tableOcrPolicy: process.env.MARKER_TABLE_OCR_POLICY ?? "auto",
    useLlm: envFlag(process.env.MARKER_USE_LLM),
  };
}

export interface ProviderResult {
  providerJobId: string | null;
  metrics: ProviderMetrics;
  resultReady: boolean;
}

async function signJobUrls(
  storage: StoreS3,
  job: MarkerJobRow,
  ttlSeconds: number,
): Promise<{ sourceUrl: string; resultUrl: string }> {
  try {
    const [sourceUrl, resultUrl] = await Promise.all([
      storage.getExternalSignUrl(job.source_key, ttlSeconds),
      // Immutable result writes prevent a late/duplicate worker from replacing
      // the envelope that is bound to this callback ID.
      storage.getPutSignUrl(job.result_key, ttlSeconds, "application/json", true),
    ]);
    return { sourceUrl, resultUrl };
  } catch (error) {
    // signing happens before any provider call, so nothing can be running
    throw new MarkerDispatchRejectedError(
      `Marker object URLs could not be signed: ${errorMessage(error)}`,
    );
  }
}

async function dispatchVast(
  storage: StoreS3,
  job: MarkerJobRow,
  ttlSeconds: number,
): Promise<ProviderResult> {
  const { sourceUrl, resultUrl } = await signJobUrls(storage, job, ttlSeconds);
  const sourceBytes =
    job.source_bytes === null ? null : Number(job.source_bytes);
  const result = await requestVastEndpoint<{
    success?: boolean;
    requestId?: string;
    resultKey?: string;
    error?: string;
  }>(
    "/marker/job",
    {
      requestId: job.callback_id,
      sourceUrl,
      resultUrl,
      resultKey: job.result_key,
      sourceBytes,
      // Marker only needs the extension. Do not disclose a user-controlled
      // filename to the third-party worker.
      filename: "document.pdf",
      options: markerOptions(),
    },
    vastWorkloadCost(sourceBytes),
    {
      endpointName: process.env.VAST_MARKER_ENDPOINT_NAME?.trim() ?? "",
      endpointApiKey: process.env.VAST_MARKER_ENDPOINT_API_KEY?.trim() ?? "",
      totalTimeoutMs: positiveIntEnv(
        "VAST_MARKER_TOTAL_TIMEOUT_MS",
        20 * 60 * 1_000,
      ),
      workerTimeoutMs: positiveIntEnv(
        "VAST_MARKER_WORKER_TIMEOUT_MS",
        15 * 60 * 1_000,
      ),
      // A lost response is an unknown paid outcome. Never retry a worker call
      // inside the provider client; recovery observes the stable result object
      // instead of issuing another conversion.
      maxWorkerAttempts: 1,
      maxPollIntervalMs: positiveIntEnv(
        "VAST_MARKER_MAX_POLL_INTERVAL_MS",
        5_000,
      ),
    },
  );
  if (result.response.success !== true) {
    // the single worker attempt answered for itself, so no result is coming
    throw new MarkerDispatchRejectedError(
      `Vast Marker worker rejected the job: ${result.response.error ?? "unknown error"}`,
    );
  }
  if (
    result.response.resultKey &&
    result.response.resultKey !== job.result_key
  ) {
    throw new Error("Vast Marker worker returned a mismatched result key");
  }
  if (result.response.requestId && result.response.requestId !== job.callback_id) {
    throw new Error("Vast Marker worker returned a mismatched request ID");
  }
  if ((await storage.getObjectMeta(job.result_key)) === undefined) {
    throw new Error("Vast Marker worker returned before its result was durable");
  }

  return {
    // Vast request_idx is a router correlation value, not a durable provider
    // job ID. Keep it only in provider_metrics.
    providerJobId: job.provider_job_id,
    metrics: result.metrics,
    resultReady: true,
  };
}

async function dispatchRunPod(
  storage: StoreS3,
  job: MarkerJobRow,
  ttlSeconds: number,
): Promise<ProviderResult> {
  const config = runpodConfig(job.callback_id);
  const { sourceUrl, resultUrl } = await signJobUrls(storage, job, ttlSeconds);
  const submitted = await submitRunPodJob(
    {
      requestId: job.callback_id,
      sourceUrl,
      resultUrl,
      resultKey: job.result_key,
      // The third-party worker never receives Oghma user/note IDs or an
      // original filename. Its v1 object envelope binds the opaque callback
      // ID and deterministic result key before Oghma accepts completion.
      filename: "document.pdf",
      options: markerOptions(),
      submittedAtUnixMs: Date.now(),
    },
    config,
  );
  return {
    providerJobId: submitted.jobId,
    metrics: submitted.metrics,
    // /run acknowledges queue ownership, not a durable result. The callback
    // and immutable-object observer advance this state without a second paid
    // submission if the acknowledgement was lost.
    resultReady: false,
  };
}

export async function dispatchToProvider(
  storage: StoreS3,
  job: MarkerJobRow,
  ttlSeconds: number,
): Promise<ProviderResult> {
  if (job.provider === "vast") {
    if (!vastConfigured()) {
      throw new MarkerDispatchRejectedError("Vast Marker is not configured");
    }
    return await dispatchVast(storage, job, ttlSeconds);
  }
  if (job.provider === "runpod") {
    return await dispatchRunPod(storage, job, ttlSeconds);
  }
  throw new MarkerDispatchRejectedError(
    `Unsupported Marker provider: ${String(job.provider)}`,
  );
}
