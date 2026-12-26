import type { ErrorEvent, EventHint, StreamedSpanJSON } from "@sentry/core";

// every static segment under src/app, so a route keeps its shape and only the
// dynamic parts become [id]. unknown segments can contain note titles, share
// tokens or storage keys. the monitoring test fails when a new route adds one
export const routeSegments = new Set(
  `.well-known _not-found about achievements actions admin agent agent-api.json agent-sitemap.xml agents.md ai ai.md
  analytics anki annotations answer api assetlinks.json assets assignment assignments assist auth auth.md authorize avatar
  backlinks blog board calendar callback cancel canvas cards change-password chat children claim complete confirm
  connect contact cookies course courses coursework dashboard delete-account download downloads error events exams
  exchange explain export faq.md file forgot-password generations global-search health ical identity image import info
  info.md ingestion-status internal items jobs llms-full.txt llms.txt login logout logs marker marketing
  materials mcp me messages mobile names notes oauth-authorization-server oauth-protected-resource offline
  onboarding openapi.json openrouter papers password-reset path pdf planner pomodoro pricing pricing.md privacy
  progress questions quiz refresh register related reminders request resend-verification reset-password retry
  review-dates search sections session sessions settings setup shown-in start status streak stream study-map
  study-maps study-plan summary sync syntax-guide tags terms time-blocks token token-state topics trash tree undo upload
  vault verify verify-email welcome wiki-links`.split(/\s+/),
);

// next's own route templates name their dynamic segments, e.g. /blog/[slug]
const ROUTE_PARAM = /^\[{1,2}(?:\.\.\.)?[A-Za-z]+\]{1,2}$/;

export function monitoringPath(value: string): string {
  try {
    const path = new URL(value, "https://oghmanotes.ie").pathname;
    return path
      .split("/")
      .map((part) => (!part || routeSegments.has(part) || ROUTE_PARAM.test(part) ? part : "[id]"))
      .join("/");
  } catch {
    return "/[unknown]";
  }
}

// set from code by monitorOperation and the logger, revalidated because any SDK caller can tag
const tagPatterns = {
  service: /^[a-z][a-z0-9-]{0,39}$/,
  operation: /^[a-z][a-z0-9 ._:-]{0,79}$/,
  task: /^[a-z][a-z0-9 ._:-]{0,79}$/,
  stage: /^[a-z][a-z0-9 ._:-]{0,79}$/,
  step: /^[a-z][a-z0-9 ._:-]{0,79}$/,
  job: /^[a-z][a-z-]{0,59}$/,
  errorCode: /^[A-Za-z0-9_.-]{1,40}$/,
  redisCommand: /^[A-Za-z][A-Za-z0-9_.:-]{0,39}$/,
  logMessage: /^[A-Za-z][A-Za-z0-9 ,.:;()'/_-]{0,119}$/,
  requestId: /^(?:[0-9a-f]{8}|[0-9a-f]{32})$/,
  jobId: /^[0-9a-f]{8}$/,
};

/**
 * What failed, without the message: a node or postgres code (ENOSPC, 23505),
 * or for a Redis reply the server's error prefix (MISCONF, WRONGTYPE) and the
 * rejected command's name. ioredis leaves `code` unset on replies
 */
export function errorTags(error: unknown): { errorCode?: string; redisCommand?: string } {
  if (!(error instanceof Error)) return {};
  const code = "code" in error ? error.code : undefined;
  const command = "command" in error ? error.command : undefined;
  const redisCommand =
    typeof command === "object" && command !== null && "name" in command && typeof command.name === "string"
      ? command.name
      : undefined;
  const redisCode = redisCommand && /^[A-Z][A-Z_]{1,31}(?= )/.exec(error.message)?.[0];
  return safeTags({ errorCode: typeof code === "string" ? code : redisCode, redisCommand });
}

function safeTags(tags: ErrorEvent["tags"]): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [name, pattern] of Object.entries(tagPatterns)) {
    const value = tags?.[name];
    if (typeof value === "string" && pattern.test(value)) kept[name] = value;
  }
  return kept;
}

export function sanitizeError(event: ErrorEvent, hint?: EventHint): ErrorEvent {
  const trace = event.contexts?.trace;
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    level: event.level,
    platform: event.platform,
    release: event.release,
    environment: event.environment,
    sdk: event.sdk,
    debug_meta: event.debug_meta,
    // an absent IP can still be geolocated during ingestion
    user: { ip_address: "0.0.0.0" },
    // messages can contain document text or provider response bodies
    message: event.exception ? undefined : "Application operation failed",
    exception: event.exception && {
      values: event.exception.values?.map((exception) => ({
        type:
          exception.type?.match(/^[A-Za-z][A-Za-z0-9_.]{0,79}$/)?.[0] ??
          "Error",
        value: "Error details withheld; inspect the stack and operation",
        mechanism: exception.mechanism && {
          type: exception.mechanism.type,
          handled: exception.mechanism.handled,
        },
        stacktrace: exception.stacktrace && {
          frames: exception.stacktrace.frames?.map((frame) => ({
            filename: frame.filename?.split(/[?#]/, 1)[0],
            function: frame.function,
            lineno: frame.lineno,
            colno: frame.colno,
            in_app: frame.in_app,
            module: frame.module,
          })),
        },
      })),
    },
    contexts: trace
      ? {
          trace: {
            trace_id: trace.trace_id,
            span_id: trace.span_id,
            parent_span_id: trace.parent_span_id,
            op: trace.op,
            status: trace.status,
          },
        }
      : undefined,
    // uncaught errors and library errors arrive without the logger's tags
    tags: safeTags({ ...errorTags(hint?.originalException), ...event.tags }),
    request: event.request && {
      method: event.request.method,
      url: event.request.url ? monitoringPath(event.request.url) : undefined,
    },
  };
}

const spanAttributes = new Set([
  "sentry.op",
  "sentry.origin",
  "sentry.kind",
  "sentry.sample_rate",
  "sentry.segment.name.source",
  "sentry.release",
  "sentry.environment",
  "service.name",
  "deployment.environment.name",
  "http.request.method",
  "http.response.status_code",
  "http.method",
  "http.status_code",
  "db.system",
  "db.system.name",
  "db.operation.name",
  "messaging.system",
  "messaging.operation.name",
  "server.port",
  "gen_ai.operation.name",
  "gen_ai.request.model",
  "gen_ai.response.model",
  "gen_ai.usage.input_tokens",
  "gen_ai.usage.output_tokens",
]);

export function sanitizeSpan(span: StreamedSpanJSON): StreamedSpanJSON {
  const op =
    typeof span.attributes["sentry.op"] === "string"
      ? span.attributes["sentry.op"]
      : "operation";
  const route = span.attributes["http.route"];
  const method =
    span.attributes["http.request.method"] ?? span.attributes["http.method"];
  const manual =
    /^(study\.(classify|taxonomy|paper)|worker\.(canvas|chat|note-reindex)|sentry\.verify)$/.test(
      span.name,
    );
  const name = manual
    ? span.name
    : op === "middleware"
      ? /^middleware (GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(span.name) ? span.name : op
    : typeof route === "string"
      ? `${typeof method === "string" ? method : op} ${monitoringPath(route)}`
      : /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) /.test(span.name)
        ? `${span.name.split(" ", 1)[0]} ${monitoringPath(span.name.slice(span.name.indexOf(" ") + 1))}`
        : op === "pageload" || op === "navigation"
          ? `${op} ${monitoringPath(span.name)}`
          : op;
  return {
    trace_id: span.trace_id,
    span_id: span.span_id,
    parent_span_id: span.parent_span_id,
    name,
    start_timestamp: span.start_timestamp,
    end_timestamp: span.end_timestamp,
    status: span.status,
    is_segment: span.is_segment,
    attributes: Object.fromEntries(
      Object.entries(span.attributes).filter(([key]) =>
        spanAttributes.has(key),
      ),
    ),
  };
}

export const privateDataCollection = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
};
