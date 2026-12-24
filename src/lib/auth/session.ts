// shared auth utilities — JWT, sessions, response formatting

import { readBoundedBody, BodyTooLargeError } from "@/lib/http/bounded-body";
import jwt from "jsonwebtoken";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import sql from "@/database/pgsql";
import { auth } from "@/auth";
import { ApiError } from "@/lib/api-errors";
import { generateTraceId, getTraceId } from "@/lib/trace";

export interface SessionUser {
  user_id: string;
  email: string;
  session_version: number;
}

export type JWTPayload = Record<string, unknown>;
type JsonObject = Record<string, unknown>;
function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}


function requireJWTSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET environment variable is not set");
  }
  return secret;
}

// a session token names what it is, so a token minted for anything else with
// the same secret is never read as a session
const SESSION_AUDIENCE = "oghma-session";
const SESSION_ISSUER = "oghmanotes";
// tokens signed before aud and iss existed live at most 30 days (remember me).
// they are accepted until this date so the deploy signs nobody out. delete this
// branch once it has passed
const UNSCOPED_SESSION_TOKENS_UNTIL = Date.UTC(2027, 0, 31);

export function generateJWTToken(
  payload: JWTPayload,
  expiresIn: string = "1d",
): string {
  return jwt.sign(payload, requireJWTSecret(), {
    expiresIn,
    audience: SESSION_AUDIENCE,
    issuer: SESSION_ISSUER,
  } as jwt.SignOptions);
}

export function verifyJWTToken(token: string): JWTPayload | null {
  const secret = requireJWTSecret();
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
    if (typeof decoded === "string") return null;
    if (decoded.aud === undefined && decoded.iss === undefined) {
      return Date.now() < UNSCOPED_SESSION_TOKENS_UNTIL ? decoded : null;
    }
    return decoded.aud === SESSION_AUDIENCE && decoded.iss === SESSION_ISSUER ? decoded : null;
  } catch (_error) {
    return null;
  }
}


async function createSessionCookie(
  token: string,
  expiryDays: number = 1,
): Promise<void> {
  const expires = new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000);

  (await cookies()).set("session", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    expires: expires,
    // lax, like the Auth.js cookie: strict dropped the cookie on links opened
    // from other sites, so password users landed on /login while signed in
    sameSite: "lax",
    path: "/",
  });
}

const SESSION_COOKIE_NAMES = [
  "session",
  "authjs.session-token",
  "__Secure-authjs.session-token",
];
// Auth.js splits a large session JWT into numbered chunks
const CHUNKED_SESSION_COOKIE = /^(?:__Secure-)?authjs\.session-token\.\d+$/;

/**
 * Expire every cookie that can carry a session, including Auth.js chunks the
 * request actually sent. extraNames covers Auth.js flow state on logout; don't
 * clear csrf on other paths or a sign-in running in another tab breaks.
 */
export function clearSessionCookies(
  response: NextResponse,
  request: NextRequest,
  extraNames: readonly string[] = [],
): NextResponse {
  const names = new Set([...SESSION_COOKIE_NAMES, ...extraNames]);
  for (const cookie of request.cookies.getAll()) {
    if (CHUNKED_SESSION_COOKIE.test(cookie.name)) names.add(cookie.name);
  }
  for (const name of names) {
    response.cookies.set(name, "", {
      path: "/",
      maxAge: 0,
      httpOnly: true,
      sameSite: "lax",
      secure: name.startsWith("__") || request.nextUrl.protocol === "https:",
    });
  }
  return response;
}

// remembers which account last used this browser after its session is gone, so
// /api/auth/me can tell an expired session from a revoked one. it only goes to
// that route, and the audience stops it ever being read as a session
const LAST_SESSION_AUDIENCE = "oghma-last-session";
const LAST_SESSION_DAYS = 365;

function setLastSessionCookie(response: NextResponse, value: string, days: number): NextResponse {
  response.cookies.set("last-session", value, {
    path: "/api/auth/me",
    maxAge: days * 24 * 60 * 60,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  return response;
}

export function rememberLastSession(response: NextResponse, user: SessionUser): NextResponse {
  const token = jwt.sign(
    { user_id: user.user_id, session_version: user.session_version },
    requireJWTSecret(),
    {
      expiresIn: `${LAST_SESSION_DAYS}d`,
      audience: LAST_SESSION_AUDIENCE,
      issuer: SESSION_ISSUER,
    },
  );
  return setLastSessionCookie(response, token, LAST_SESSION_DAYS);
}

export function forgetLastSession(response: NextResponse): NextResponse {
  return setLastSessionCookie(response, "", 0);
}

/**
 * Whether the account that last used this browser has since signed out
 * everywhere, reset its password or been deleted. False when the session only
 * expired, or when the browser carries no proof of who used it.
 */
export async function lastSessionRevoked(request: NextRequest): Promise<boolean> {
  const token = request.cookies.get("last-session")?.value;
  if (!token) return false;
  const secret = requireJWTSecret();
  let payload: JWTPayload | string;
  try {
    payload = jwt.verify(token, secret, {
      algorithms: ["HS256"],
      audience: LAST_SESSION_AUDIENCE,
      issuer: SESSION_ISSUER,
    });
  } catch {
    return false;
  }
  if (
    typeof payload === "string" ||
    typeof payload.user_id !== "string" ||
    !Number.isSafeInteger(payload.session_version)
  ) {
    return false;
  }
  const [current] = await sql`
    SELECT user_id FROM app.login
    WHERE user_id = ${payload.user_id}::uuid
      AND session_version = ${Number(payload.session_version)}
      AND is_active = true AND deleted_at IS NULL
  `;
  return !current;
}

async function getSessionCookie(): Promise<string | undefined> {
  const cookieStore = await cookies();
  return cookieStore.get("session")?.value;
}

// presence uses the same revocation and account checks as other endpoints
export async function validateSessionLite(): Promise<{
  user_id: string;
} | null> {
  const user = await validateSession();
  return user ? { user_id: user.user_id } : null;
}

export async function validateSession(
  _request?: unknown,
): Promise<SessionUser | null> {
  const token = await getSessionCookie();
  if (token) {
    const payload = verifyJWTToken(token);
    if (
      typeof payload?.user_id === "string" &&
      Number.isSafeInteger(payload.session_version)
    ) {
      const [user] = await sql<SessionUser[]>`
        SELECT user_id, email, session_version FROM app.login
        WHERE user_id = ${payload.user_id}::uuid
          AND session_version = ${Number(payload.session_version)}
          AND email_verified = true
          AND is_active = true AND deleted_at IS NULL
        LIMIT 1
      `;
      if (user) return user;
    }
  }

  const session = await auth();
  if (session?.validationUnavailable)
    throw new ApiError(503, "Unable to verify session");
  if (session?.user?.id && Number.isSafeInteger(session.user.sessionVersion)) {
    const [user] = await sql<SessionUser[]>`
      SELECT user_id, email, session_version FROM app.login
      WHERE user_id = ${session.user.id}::uuid
        AND session_version = ${Number(session.user.sessionVersion)}
        AND email_verified = true
        AND is_active = true AND deleted_at IS NULL
      LIMIT 1
    `;
    if (user) return user;
  }
  return null;
}

/**
 * Return the authenticated account identifier for routes that do not need the
 * rest of the session record. The lookup still verifies that the account is
 * active and has not been deleted.
 */
export async function getAuthenticatedUserId(): Promise<string | null> {
  return (await validateSession())?.user_id ?? null;
}


function responseTraceId(): string {
  const traceId = getTraceId();
  return traceId === "no-trace" ? generateTraceId() : traceId;
}

function createSuccessResponse(
  data: Record<string, unknown>,
  status: number = 200,
): NextResponse {
  return NextResponse.json({ success: true, ...data }, { status });
}

export function createErrorResponse(
  message: string,
  status: number = 400,
  additionalData: Record<string, unknown> = {},
): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: message,
      ...additionalData,
      traceId: responseTraceId(),
    },
    { status },
  );
}

export function createValidationErrorResponse(errors: unknown): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: "Validation failed",
      details: errors,
      validationErrors: errors,
      traceId: responseTraceId(),
    },
    { status: 400 },
  );
}


export async function createAuthSession(
  user: SessionUser,
  expiryDays: number = 1,
): Promise<NextResponse> {
  if (!Number.isSafeInteger(user.session_version)) {
    throw new Error("Session version is required");
  }
  const token = generateJWTToken(
    {
      user_id: user.user_id,
      email: user.email,
      session_version: user.session_version,
    },
    `${expiryDays}d`,
  );

  await createSessionCookie(token, expiryDays);

  return createSuccessResponse({
    user: {
      user_id: user.user_id,
      email: user.email,
    },
  });
}


export async function parseJsonBody(
  request: Request,
): Promise<{ data: JsonObject | null; error: NextResponse | null }> {
  const contentType = request.headers.get("content-type");
  if (!contentType || !contentType.includes("application/json")) {
    return {
      data: null,
      error: createErrorResponse("Content-Type must be application/json", 415),
    };
  }

  try {
    const value: unknown = JSON.parse(
      new TextDecoder().decode(await readBoundedBody(request, 64 * 1024)),
    );
    return {
      data: isJsonObject(value) ? value : null,
      error: null,
    };
  } catch (_parseError) {
    if (_parseError instanceof BodyTooLargeError)
      return {
        data: null,
        error: createErrorResponse("Request body too large", 413),
      };
    return {
      data: null,
      error: createErrorResponse("Invalid JSON in request body", 400),
    };
  }
}
