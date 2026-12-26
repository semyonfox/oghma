// Queue facade for Canvas imports, extraction, chat generation, and Marker dispatch.
// Defaults to BullMQ for local/current homelab compatibility. Set
// QUEUE_PROVIDER=cloudflare to publish to Cloudflare Queues over HTTP.
import { Queue, type JobsOptions } from "bullmq";
import IORedis from "ioredis";
import { generateUUID } from "@/lib/utils/uuid";
import { isRecord } from "@/lib/utils/is-record";
import logger from "@/lib/logger";
import { getRequestId, getTraceContext, subjectIds } from "@/lib/trace";

export type QueueProvider = "bullmq" | "cloudflare";

interface CloudflareQueueMessage {
  body: Record<string, unknown>;
  content_type?: "json";
  delay_seconds?: number;
}

interface CloudflareQueueConfig {
  accountId: string;
  apiToken: string;
}

let _connection: IORedis | null = null;

function getConnection(): IORedis {
  if (_connection) return _connection;
  _connection = new IORedis({
    host: process.env.REDIS_HOST ?? "localhost",
    port: parseInt(process.env.REDIS_PORT ?? "6379", 10),
    maxRetriesPerRequest: null,
  });
  return _connection;
}

const BASE_CANVAS_IMPORT_QUEUE = "canvas-import";
const BASE_EXTRACT_RETRY_QUEUE = "extract-retry";
const BASE_CHAT_GENERATION_QUEUE = "chat-generation";
const BASE_MARKER_DISPATCH_QUEUE = "marker-dispatch";

function sanitizeQueuePrefix(value: string | undefined): string | null {
  const sanitized = value
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return sanitized || null;
}

function queuePrefixFromUrl(value: string | undefined): string | null {
  if (!value) return null;

  try {
    return sanitizeQueuePrefix(new URL(value).hostname);
  } catch {
    return sanitizeQueuePrefix(value);
  }
}

function getQueuePrefix(): string {
  return (
    sanitizeQueuePrefix(process.env.QUEUE_PREFIX) ??
    sanitizeQueuePrefix(process.env.BULLMQ_QUEUE_PREFIX) ??
    sanitizeQueuePrefix(process.env.DEPLOY_ENV) ??
    queuePrefixFromUrl(
      process.env.NEXT_PUBLIC_APP_URL ??
        process.env.APP_BASE_URL ??
        process.env.NEXTAUTH_URL,
    ) ??
    sanitizeQueuePrefix(process.env.STORAGE_PREFIX) ??
    sanitizeQueuePrefix(process.env.NODE_ENV) ??
    "local"
  );
}

function prefixedQueueName(baseName: string): string {
  return `${getQueuePrefix()}-${baseName}`;
}

export const CANVAS_IMPORT_QUEUE = prefixedQueueName(BASE_CANVAS_IMPORT_QUEUE);
export const EXTRACT_RETRY_QUEUE = prefixedQueueName(BASE_EXTRACT_RETRY_QUEUE);
export const CHAT_GENERATION_QUEUE = prefixedQueueName(BASE_CHAT_GENERATION_QUEUE);
export const MARKER_DISPATCH_QUEUE = prefixedQueueName(BASE_MARKER_DISPATCH_QUEUE);

export function getQueueProvider(): QueueProvider {
  const provider = process.env.QUEUE_PROVIDER?.toLowerCase();
  if (!provider || provider === "bullmq") return "bullmq";
  if (provider === "cloudflare" || provider === "cf") return "cloudflare";
  throw new Error(`Unsupported QUEUE_PROVIDER: ${process.env.QUEUE_PROVIDER}`);
}

let _canvasImportQueue: Queue | null = null;
let _chatGenerationQueue: Queue | null = null;
let _markerDispatchQueue: Queue | null = null;

export function getCanvasImportQueue(): Queue {
  if (_canvasImportQueue) return _canvasImportQueue;
  _canvasImportQueue = new Queue(CANVAS_IMPORT_QUEUE, {
    connection: getConnection(),
  });
  return _canvasImportQueue;
}

export function getChatGenerationQueue(): Queue {
  if (_chatGenerationQueue) return _chatGenerationQueue;
  _chatGenerationQueue = new Queue(CHAT_GENERATION_QUEUE, {
    connection: getConnection(),
  });
  return _chatGenerationQueue;
}

export function getMarkerDispatchQueue(): Queue {
  if (_markerDispatchQueue) return _markerDispatchQueue;
  _markerDispatchQueue = new Queue(MARKER_DISPATCH_QUEUE, {
    connection: getConnection(),
  });
  return _markerDispatchQueue;
}

export async function enqueueChatGeneration(generationId: string): Promise<void> {
  if (getQueueProvider() !== "bullmq") {
    throw new Error("Chat generation currently requires the BullMQ queue provider");
  }
  await addBullMqJob(
    getChatGenerationQueue(),
    "chat-generation",
    { type: "chat-generation", generationId },
    {
      jobId: generationId,
      attempts: 2,
      backoff: { type: "exponential", delay: 2_000 },
      removeOnComplete: { count: 200 },
      removeOnFail: { count: 200 },
    },
  );
}

/** Republish durable work under a fresh queue id after its DB lease expires. */
export async function enqueueRecoveredChatGeneration(
  generationId: string,
): Promise<void> {
  if (getQueueProvider() !== "bullmq") {
    throw new Error("Chat generation currently requires the BullMQ queue provider");
  }
  await addBullMqJob(
    getChatGenerationQueue(),
    "chat-generation",
    { type: "chat-generation", generationId },
    {
      jobId: `recovery-${generationId}-${generateUUID()}`,
      attempts: 2,
      backoff: { type: "exponential", delay: 2_000 },
      removeOnComplete: { count: 200 },
      removeOnFail: { count: 200 },
    },
  );
}

function positiveIntegerEnv(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export class QueuePublishTimeoutError extends Error {
  constructor(queueName: string, timeoutMs: number) {
    super(`Queue publish to ${queueName} timed out after ${timeoutMs}ms`);
    this.name = "QueuePublishTimeoutError";
  }
}

function publishTimeoutMs(): number {
  return positiveIntegerEnv("QUEUE_PUBLISH_TIMEOUT_MS", 10_000);
}

// ioredis queues commands while Redis is down, so an unbounded add hangs an
// API request or worker poll until Redis returns. A late add can still land
// after this rejects; that is safe because every consumer claims its work
// from the database before acting on it
async function withPublishTimeout<T>(
  queueName: string,
  publish: Promise<T>,
): Promise<T> {
  const timeoutMs = publishTimeoutMs();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new QueuePublishTimeoutError(queueName, timeoutMs)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([publish, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** carry the request's id in the message, so the job's log lines and errors lead back to it */
function withRequestId(data: Record<string, unknown>): Record<string, unknown> {
  const requestId = getRequestId();
  return requestId ? { ...data, requestId } : data;
}

// recovery polls publish outside any trace and would repeat this every 30 seconds
function logQueued(data: Record<string, unknown>): void {
  if (getTraceContext()) logger.info("job queued", { ...subjectIds(data), queuedJob: data.type });
}

async function addBullMqJob(
  queue: Queue,
  name: string,
  data: Record<string, unknown>,
  opts: JobsOptions,
): Promise<void> {
  await withPublishTimeout(queue.name, queue.add(name, withRequestId(data), opts));
  logQueued(data);
}

/**
 * Total deliveries allowed for Canvas discovery and per-file jobs. Consumers
 * use the same value to decide whether a failed delivery should return to its
 * durable pending state.
 */
export function getCanvasQueueAttemptLimit(): number {
  return positiveIntegerEnv("CANVAS_FILE_QUEUE_MAX_ATTEMPTS", 3);
}

/** Total deliveries allowed while applying an already-produced Marker result. */
export function getMarkerCompletionAttemptLimit(): number {
  return positiveIntegerEnv("MARKER_COMPLETION_MAX_ATTEMPTS", 3);
}

// Bounded retries are safe for canvas-import (workers atomically reclaim a
// pending row before mutating; see src/lib/canvas/import-extraction.ts) and
// extract-retry.
// Vault import overrides attempts to 1: the user restarts a failed import, and
// BullMQ redelivers a dead worker's job regardless. Both resume (ADR-0001).
// Other Canvas jobs keep these defaults and a small history for visibility.
function defaultCanvasJobOptions(): JobsOptions {
  return {
    removeOnComplete: { count: 200 },
    removeOnFail: { count: 200 },
    attempts: getCanvasQueueAttemptLimit(),
    backoff: { type: "exponential", delay: 1000 },
  };
}

function getCloudflareQueueConfig(): CloudflareQueueConfig {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? process.env.CF_ACCOUNT_ID;
  const apiToken =
    process.env.CLOUDFLARE_QUEUES_API_TOKEN ??
    process.env.CLOUDFLARE_QUEUE_API_TOKEN ??
    process.env.CF_QUEUES_API_TOKEN;
  if (!accountId || !apiToken) {
    const missing = [
      ...(accountId ? [] : ["CLOUDFLARE_ACCOUNT_ID"]),
      ...(apiToken ? [] : ["CLOUDFLARE_QUEUES_API_TOKEN"]),
    ];
    throw new Error(
      `Missing Cloudflare Queues configuration for QUEUE_PROVIDER=cloudflare: ${missing.join(", ")}`,
    );
  }

  return { accountId, apiToken };
}

// A queue ID is only required by deployments that publish to or pull from it.
const CLOUDFLARE_QUEUE_ID_VARS: Record<string, string> = {
  [CANVAS_IMPORT_QUEUE]: "CLOUDFLARE_CANVAS_IMPORT_QUEUE_ID",
  [EXTRACT_RETRY_QUEUE]: "CLOUDFLARE_EXTRACT_RETRY_QUEUE_ID",
  [MARKER_DISPATCH_QUEUE]: "CLOUDFLARE_MARKER_DISPATCH_QUEUE_ID",
};

function getCloudflareQueueId(queueName: string): string {
  const variableName = CLOUDFLARE_QUEUE_ID_VARS[queueName];
  if (!variableName) {
    throw new Error(`Unknown Cloudflare queue name: ${queueName}`);
  }
  const queueId = process.env[variableName];
  if (!queueId) {
    throw new Error(
      `Missing Cloudflare Queues configuration for QUEUE_PROVIDER=cloudflare: ${variableName}`,
    );
  }
  return queueId;
}

function cloudflareQueueUrl(queueId: string, action?: "messages" | "pull" | "ack"): string {
  const { accountId } = getCloudflareQueueConfig();
  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/queues/${queueId}/messages`;
  return action && action !== "messages" ? `${base}/${action}` : base;
}

async function cloudflareQueueRequest<T>(
  queueId: string,
  action: "messages" | "pull" | "ack",
  body: unknown,
): Promise<T> {
  const { apiToken } = getCloudflareQueueConfig();
  const response = await fetch(cloudflareQueueUrl(queueId, action), {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(publishTimeoutMs()),
  });

  const text = await response.text();
  // a gateway error page is not JSON; keep the status in the thrown error
  const payload = text ? parseJsonRecord(text) ?? {} : {};
  if (!response.ok || payload.success === false) {
    throw new Error(
      `Cloudflare Queues request failed (${response.status}): ${cloudflareErrorMessage(payload) || response.statusText}`,
    );
  }

  return payload as T;
}

function cloudflareErrorMessage(payload: Record<string, unknown>): string {
  const errors = Array.isArray(payload.errors) ? payload.errors : [];
  const messages = errors.flatMap((error) =>
    isRecord(error) && typeof error.message === "string" && error.message
      ? [error.message]
      : [],
  );
  if (messages.length > 0) return messages.join("; ");
  return typeof payload.message === "string" ? payload.message : "";
}

async function sendCloudflareQueueMessage(
  queueName: string,
  message: CloudflareQueueMessage,
): Promise<void> {
  await cloudflareQueueRequest(getCloudflareQueueId(queueName), "messages", {
    ...message,
    body: withRequestId(message.body),
  });
  logQueued(message.body);
}

function delayMillisToSeconds(delay?: number): number | undefined {
  if (!delay || delay <= 0) return undefined;
  return Math.ceil(delay / 1000);
}

export async function enqueueCanvasJob(
  type: string,
  data: Record<string, unknown>,
  opts: JobsOptions = {},
): Promise<void> {
  if (getQueueProvider() === "cloudflare") {
    await sendCloudflareQueueMessage(CANVAS_IMPORT_QUEUE, {
      body: { type, ...data },
      content_type: "json",
      delay_seconds: delayMillisToSeconds(opts.delay),
    });
    return;
  }

  await addBullMqJob(
    getCanvasImportQueue(),
    type,
    { type, ...data },
    { ...defaultCanvasJobOptions(), ...opts },
  );
}

/**
 * Publish Canvas discovery. The BullMQ id dedupes the minute-by-minute orphan
 * republication while a message is still waiting; the attempt count keeps a
 * requeued discovery distinct from the delivery that already ran.
 */
export async function enqueueCanvasDiscoverJob(
  jobId: string,
  userId: string,
  executionAttempts = 0,
): Promise<void> {
  await enqueueCanvasJob("canvas-discover", { jobId, userId }, {
    jobId: `canvas-discover-${jobId}-${executionAttempts}`,
    // a retained completed or failed job would make BullMQ silently ignore
    // the next publication with the same id
    removeOnComplete: true,
    removeOnFail: true,
  });
}

export async function enqueueExtractRetryJob(
  data: Record<string, unknown>,
  delaySeconds: number,
): Promise<void> {
  if (getQueueProvider() === "cloudflare") {
    await sendCloudflareQueueMessage(CANVAS_IMPORT_QUEUE, {
      body: { type: "extract-retry", ...data },
      content_type: "json",
      delay_seconds: delaySeconds,
    });
    return;
  }

  await addBullMqJob(
    getCanvasImportQueue(),
    "extract-retry",
    { type: "extract-retry", ...data },
    { ...defaultCanvasJobOptions(), delay: delaySeconds * 1000 },
  );
}

// a note save must not wait for the embedding provider. The job only names the
// note; the worker reads whatever content is current when it runs, so a burst
// of saves collapses into one delayed job plus at most one follow-up queued
// behind an active run.
const NOTE_REINDEX_DELAY_MS = 15_000;

export async function enqueueNoteReindexJob(
  noteId: string,
  userId: string,
): Promise<void> {
  if (getQueueProvider() === "cloudflare") {
    await sendCloudflareQueueMessage(CANVAS_IMPORT_QUEUE, {
      body: { type: "note-reindex", noteId, userId },
      content_type: "json",
      delay_seconds: delayMillisToSeconds(NOTE_REINDEX_DELAY_MS),
    });
    return;
  }

  await addBullMqJob(
    getCanvasImportQueue(),
    "note-reindex",
    { type: "note-reindex", noteId, userId },
    {
      ...defaultCanvasJobOptions(),
      delay: NOTE_REINDEX_DELAY_MS,
      deduplication: { id: `note-reindex:${noteId}`, keepLastIfActive: true },
    },
  );
}

export async function enqueueMarkerDispatchJob(
  callbackId: string,
): Promise<void> {
  // A transport timeout can mean the GPU is still working. Re-delivery is
  // harmless because marker-serverless claims state atomically, but this
  // queue must not itself create a second paid provider attempt.
  const attempts = 1;
  const data = { type: "marker-dispatch", callbackId };

  if (getQueueProvider() === "cloudflare") {
    await sendCloudflareQueueMessage(MARKER_DISPATCH_QUEUE, {
      body: data,
      content_type: "json",
    });
    return;
  }

  await addBullMqJob(getMarkerDispatchQueue(), "marker-dispatch", data, {
    ...defaultCanvasJobOptions(),
    jobId: `marker-dispatch-${callbackId}`,
    attempts,
    removeOnComplete: true,
    removeOnFail: true,
  });
}

async function enqueueMarkerContinuationJob(
  type: "marker-complete" | "marker-failed",
  callbackId: string,
): Promise<void> {
  const data = { type, markerJobId: callbackId };

  if (getQueueProvider() === "cloudflare") {
    await sendCloudflareQueueMessage(CANVAS_IMPORT_QUEUE, {
      body: data,
      content_type: "json",
    });
    return;
  }

  // Completion is DB-claimed, so at-least-once delivery is safe. Remove the
  // completed job so recovery can enqueue a new deterministic job ID after a
  // crash or an exhausted transient queue delivery.
  await addBullMqJob(getCanvasImportQueue(), type, data, {
    ...defaultCanvasJobOptions(),
    jobId: `${type}-${callbackId}`,
    attempts: getMarkerCompletionAttemptLimit(),
    backoff: { type: "exponential", delay: 15_000 },
    removeOnComplete: true,
    removeOnFail: true,
  });
}

export async function enqueueMarkerCompletionJob(
  callbackId: string,
): Promise<void> {
  await enqueueMarkerContinuationJob("marker-complete", callbackId);
}

export async function enqueueMarkerFailureJob(
  callbackId: string,
): Promise<void> {
  await enqueueMarkerContinuationJob("marker-failed", callbackId);
}

export function getQueueConnection(): IORedis {
  return getConnection();
}

/** Close producer queues and the shared Redis connection, if any were opened. */
export async function closeQueues(): Promise<void> {
  const queues = [
    _canvasImportQueue,
    _chatGenerationQueue,
    _markerDispatchQueue,
  ].filter((queue): queue is Queue => queue !== null);
  _canvasImportQueue = null;
  _chatGenerationQueue = null;
  _markerDispatchQueue = null;
  await Promise.allSettled(queues.map((queue) => queue.close()));
  const connection = _connection;
  _connection = null;
  if (connection) await connection.quit().catch(() => connection.disconnect());
}

export interface CloudflarePulledMessage {
  id: string;
  lease_id: string;
  attempts?: number;
  body: unknown;
  metadata?: Record<string, string>;
}

export interface CloudflarePullResult {
  messages: CloudflarePulledMessage[];
}

export async function pullCloudflareQueueMessages(
  queueName: string,
  options: { batchSize?: number; visibilityTimeoutMs?: number } = {},
): Promise<CloudflarePullResult> {
  const queueId = getCloudflareQueueId(queueName);
  const payload = await cloudflareQueueRequest<{
    result?: { messages?: CloudflarePulledMessage[] };
  }>(queueId, "pull", {
    batch_size: options.batchSize ?? 10,
    visibility_timeout_ms: options.visibilityTimeoutMs ?? 3_600_000,
  });

  return { messages: payload.result?.messages ?? [] };
}

export async function ackCloudflareQueueMessages(
  queueName: string,
  acks: string[],
  retries: { lease_id: string; delay_seconds?: number }[] = [],
): Promise<void> {
  const queueId = getCloudflareQueueId(queueName);
  await cloudflareQueueRequest(queueId, "ack", {
    acks: acks.map((lease_id) => ({ lease_id })),
    retries,
  });
}

export function parseCloudflareQueueBody(message: CloudflarePulledMessage): Record<string, unknown> {
  if (isRecord(message.body)) {
    return message.body;
  }

  if (typeof message.body !== "string") {
    throw new Error(`Unsupported Cloudflare queue body type for message ${message.id}`);
  }

  const contentType =
    message.metadata?.["CF-Content-Type"] ??
    message.metadata?.["content-type"];
  if (contentType === "json" || contentType === "bytes") {
    // HTTP pull encodes json/bytes bodies as base64. Accept raw JSON too so
    // messages published by older tooling continue to drain safely.
    const decoded = Buffer.from(message.body, "base64").toString("utf8");
    const decodedBody = parseJsonRecord(decoded);
    if (decodedBody) return decodedBody;
  }

  const body = parseJsonRecord(message.body);
  if (!body) {
    throw new Error(`Queue message ${message.id} body must be a JSON object`);
  }
  return body;
}

/** Convert Cloudflare's one-based delivery count to BullMQ's zero-based form. */
export function cloudflareAttemptsMade(attempts: unknown): number {
  return typeof attempts === "number" &&
    Number.isInteger(attempts) &&
    attempts > 0
    ? attempts - 1
    : 0;
}

function parseJsonRecord(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
