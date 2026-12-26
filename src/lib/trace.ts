import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';

// one id per API request or worker job. the logger stamps it on every line and
// error responses return it, so a user-quoted id finds the matching logs
interface TraceContext {
  traceId: string;
  kind: 'request' | 'job';
  /** the request that queued this job, when it came from one */
  requestId?: string;
  /** queue message type, e.g. canvas-extract */
  job?: string;
  attempt?: number;
  subject?: Partial<Record<SubjectId, string>>;
}

export const SUBJECT_IDS = [
  'noteId', 'importJobId', 'importRecordId', 'markerJobId', 'generationId', 'studyMapId',
] as const;
export type SubjectId = (typeof SUBJECT_IDS)[number];

export interface JobMessage {
  id?: string;
  name?: string;
  data?: Record<string, unknown>;
  attemptsMade?: number;
}

const traceStore = new AsyncLocalStorage<TraceContext>();

// nginx's $request_id, which it also writes to its own access log
const NGINX_REQUEST_ID = /^[0-9a-f]{32}$/;
export const REQUEST_ID = /^(?:[0-9a-f]{8}|[0-9a-f]{32})$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const JOB_TYPE = /^[a-z]+(?:-[a-z]+){0,4}$/;

export function generateTraceId(): string {
  return crypto.randomUUID().slice(0, 8);
}

/** the id to quote to a user: the request's, also inside a job it queued */
export function getTraceId(): string {
  const trace = traceStore.getStore();
  return trace?.requestId ?? trace?.traceId ?? 'no-trace';
}

export function getTraceContext(): Readonly<TraceContext> | undefined {
  return traceStore.getStore();
}

export function getRequestId(): string | undefined {
  const trace = traceStore.getStore();
  return trace?.kind === 'request' ? trace.traceId : trace?.requestId;
}

export function requestTraceId(forwarded: string | null): string {
  return forwarded && NGINX_REQUEST_ID.test(forwarded) ? forwarded : generateTraceId();
}

/** the row ids in a queue message or log metadata. `jobId` there is an import's row, not a worker job */
export function subjectIds(data: Record<string, unknown>): Partial<Record<SubjectId, string>> {
  const found: Record<string, unknown> = {
    ...data,
    importJobId: data.importJobId ?? data.jobId,
    markerJobId: data.markerJobId ?? data.callbackId,
  };
  const subject: Partial<Record<SubjectId, string>> = {};
  for (const name of SUBJECT_IDS) {
    const value = found[name];
    if (typeof value === 'string' && UUID.test(value)) subject[name] = value;
  }
  return subject;
}

/** redeliveries of one queue message share an id, so its attempts read as one story */
function jobTraceId({ id, name }: JobMessage): string {
  return id ? crypto.createHash('sha256').update(`${name}:${id}`).digest('hex').slice(0, 8) : generateTraceId();
}

export function withTrace<T>(fn: () => Promise<T>, traceId = generateTraceId()): Promise<T> {
  return traceStore.run({ traceId, kind: 'request' }, fn);
}

// a nested operation, such as a note reindex inside a canvas job, keeps the outer job's id
export function withJobTrace<T>(fn: () => T, message: JobMessage = {}): T {
  if (traceStore.getStore()?.kind === 'job') return fn();
  const data = message.data ?? {};
  const job = typeof data.type === 'string' ? data.type : message.name;
  return traceStore.run({
    traceId: jobTraceId(message),
    kind: 'job',
    requestId: typeof data.requestId === 'string' && REQUEST_ID.test(data.requestId) ? data.requestId : getRequestId(),
    job: job && JOB_TYPE.test(job) ? job : undefined,
    attempt: message.attemptsMade === undefined ? undefined : message.attemptsMade + 1,
    subject: subjectIds(data),
  }, fn);
}

/** for work picked up on someone else's behalf, which must not inherit this request's id */
export function withoutTrace<T>(fn: () => T): T {
  return traceStore.exit(fn);
}
