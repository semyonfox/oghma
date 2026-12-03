import { NextRequest, NextResponse } from "next/server";
import logger from "./logger";
import { readBoundedBody, BodyTooLargeError } from "./http/bounded-body";
import { getTraceId, requestTraceId, withTrace } from "./trace";
import { monitoringPath } from "./monitoring/privacy";
import {
  validateSession,
  validateSessionLite,
  type SessionUser,
} from "./auth/session";
import { isValidUUID } from "./utils/uuid";
import { ApiError } from "./api-errors";

// ── Error classes ────────────────────────────────────────────────────────────

// defined in ./api-errors so auth.ts and worker code can throw it without importing this module
export { ApiError };

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function normalizeOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function getAllowedOrigins(request: Request): Set<string> {
  const origins = new Set<string>([new URL(request.url).origin]);

  for (const value of [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXTAUTH_URL,
    process.env.APP_BASE_URL,
  ]) {
    const origin = normalizeOrigin(value);
    if (origin) origins.add(origin);
  }

  for (const value of (process.env.CORS_ORIGINS ?? "").split(",")) {
    const origin = normalizeOrigin(value.trim());
    if (origin) origins.add(origin);
  }

  return origins;
}

export function assertTrustedOrigin(request: Request | NextRequest): void {
  if (process.env.NODE_ENV === "test") return;
  if (SAFE_METHODS.has(request.method.toUpperCase())) return;

  const candidate =
    normalizeOrigin(request.headers.get("origin")) ??
    normalizeOrigin(request.headers.get("referer"));

  if (!candidate) {
    throw new ApiError(403, "Invalid request origin", "Missing Origin/Referer");
  }

  if (!getAllowedOrigins(request).has(candidate)) {
    throw new ApiError(
      403,
      "Invalid request origin",
      `Origin ${candidate} not allowed`,
    );
  }
}

// ── Error response helpers ───────────────────────────────────────────────────

function extractErrorInfo(error: unknown) {
  if (error instanceof ApiError) {
    return {
      userMessage: error.userMessage,
      statusCode: error.statusCode,
      logMeta: {
        statusCode: error.statusCode,
      },
    };
  }
  return {
    userMessage: "Internal server error",
    statusCode: 500,
    logMeta: { statusCode: 500 },
  };
}

function apiErrorResponse(error: unknown): NextResponse {
  const { userMessage, statusCode, logMeta } = extractErrorInfo(error);
  // a 4xx is the request's fault, only a 5xx is ours to report, with its real stack
  if (statusCode < 500) logger.warn("operation_failed", logMeta);
  else logger.error("operation_failed", { ...logMeta, error });
  return NextResponse.json(
    { error: userMessage, traceId: getTraceId() },
    { status: statusCode },
  );
}

// traced error response for manual returns within a withErrorHandler route
export function tracedError(message: string, status: number): NextResponse {
  return NextResponse.json(
    { error: message, traceId: getTraceId() },
    { status },
  );
}

// ── Route wrapper ────────────────────────────────────────────────────────────

export type RouteParamsContext<
  Params extends Record<string, string> = Record<string, string>,
> = {
  params: Promise<Params>;
};

export function withErrorHandler<ContextArgs extends unknown[] = []>(
  handler: (request: NextRequest, ...context: ContextArgs) => Promise<NextResponse>,
): (request: NextRequest, ...context: ContextArgs) => Promise<NextResponse> {
  return (request, ...context) =>
    withTrace(async () => {
      const started = performance.now();
      let response: NextResponse;
      try {
        assertTrustedOrigin(request);
        response = await handler(request, ...context);
      } catch (error) {
        response = apiErrorResponse(error);
      }
      // a 5xx was already logged as an error and reported with its stack.
      // streamed responses (chat, events) count the time to their headers
      const line = {
        method: request.method,
        route: monitoringPath(request.url),
        status: response.status,
        durationMs: performance.now() - started,
      };
      if (response.status >= 500) logger.warn("request completed", line);
      else logger.info("request completed", line);
      return response;
    }, requestTraceId(request));
}

// ── Auth + validation shortcuts ──────────────────────────────────────────────

/**
 * Validate the session and return the user, or throw an ApiError(401).
 * Use inside a `withErrorHandler` wrapper so the error is caught automatically.
 */
export async function requireAuth(): Promise<SessionUser> {
  const user = await validateSession();
  if (!user) throw new ApiError(401, "Unauthorized");
  return user;
}

/**
 * presence returns only the identifier, with the same account and revocation
 * checks as requireAuth
 */
export async function requireAuthLite(): Promise<{ user_id: string }> {
  const user = await validateSessionLite();
  if (!user) throw new ApiError(401, "Unauthorized");
  return user;
}

/**
 * Validate that a string is a valid UUID, or throw an ApiError(400).
 * Returns the validated string for inline use.
 */
export function requireValidId(value: unknown, fieldName = "ID"): string {
  if (!isValidUUID(value)) {
    throw new ApiError(400, `Invalid ${fieldName}`);
  }
  return value;
}

/** Parse JSON while leaving payload-shape validation to the route schema. */
export async function parseJson(request: Request, maxBytes = 1024 * 1024): Promise<unknown> {
  try {
    return JSON.parse(new TextDecoder().decode(await readBoundedBody(request, maxBytes)));
  } catch (error) {
    if (error instanceof BodyTooLargeError) throw new ApiError(413, "Request body too large");
    throw new ApiError(400, "Invalid JSON body");
  }
}

/** Parse an object JSON request body, reporting client payload errors as 400s. */
export async function parseJsonObject(request: Request, maxBytes?: number): Promise<Record<string, unknown>> {
  const body = await parseJson(request, maxBytes);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "JSON body must be an object");
  }
  return body as Record<string, unknown>;
}
