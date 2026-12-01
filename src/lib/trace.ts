import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';

// one id per API request or worker job. the logger stamps it on every line and
// error responses return it, so a user-quoted id finds the matching logs
interface TraceContext {
  traceId: string;
  kind: 'request' | 'job';
}

const traceStore = new AsyncLocalStorage<TraceContext>();

// nginx's $request_id, which it also writes to its own access log
const NGINX_REQUEST_ID = /^[0-9a-f]{32}$/;

export function generateTraceId(): string {
  return crypto.randomUUID().slice(0, 8);
}

export function getTraceId(): string {
  return traceStore.getStore()?.traceId ?? 'no-trace';
}

export function getTraceContext(): Readonly<TraceContext> | undefined {
  return traceStore.getStore();
}

export function requestTraceId(request: Request): string {
  const forwarded = request.headers.get('x-request-id');
  return forwarded && NGINX_REQUEST_ID.test(forwarded) ? forwarded : generateTraceId();
}

export function withTrace<T>(fn: () => Promise<T>, traceId = generateTraceId()): Promise<T> {
  return traceStore.run({ traceId, kind: 'request' }, fn);
}

// a nested operation, such as a note reindex inside a canvas job, keeps the outer job's id
export function withJobTrace<T>(fn: () => Promise<T>): Promise<T> {
  if (traceStore.getStore()?.kind === 'job') return fn();
  return traceStore.run({ traceId: generateTraceId(), kind: 'job' }, fn);
}
