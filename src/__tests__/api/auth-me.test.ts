import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  validateSession: vi.fn(),
  getLinkedProviders: vi.fn(),
  sql: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/auth/session", async (original) => ({
  ...(await original<typeof import("@/lib/auth/session")>()),
  validateSession: mocks.validateSession,
}));
vi.mock("@/lib/auth/oauth", () => ({
  getLinkedProviders: mocks.getLinkedProviders,
}));
vi.mock("@/database/pgsql", () => ({ default: mocks.sql }));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: mocks.loggerError },
}));

import { NextRequest } from "next/server";
import { GET } from "@/app/api/auth/me/route";
import { generateJWTToken, verifyJWTToken } from "@/lib/auth/session";

describe("GET /api/auth/me", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue(null);
    mocks.validateSession.mockResolvedValue(null);
    mocks.getLinkedProviders.mockResolvedValue([]);
  });

  it("returns 401 only when both session mechanisms confirm no user", async () => {
    const response = await GET(
      new NextRequest("http://localhost/api/auth/me", {
        headers: {
          Cookie: "session=revoked; __Secure-authjs.session-token.0=revoked",
        },
      }),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie")).toContain("session=;");
    expect(response.headers.get("set-cookie")).toContain(
      "__Secure-authjs.session-token.0=;",
    );
  });

  describe("after the session is gone", () => {
    const get = (cookie = "") =>
      GET(new NextRequest("http://localhost/api/auth/me", { headers: { Cookie: cookie } }));
    /** the marker a signed-in browser holds from its last visit */
    const lastSession = async () => {
      mocks.validateSession.mockResolvedValueOnce({
        user_id: "user-1",
        email: "person@example.com",
        session_version: 3,
      });
      mocks.sql.mockResolvedValueOnce([]);
      const [cookie] = (await get()).headers.getSetCookie();
      return cookie.split(";")[0];
    };

    beforeEach(() => vi.stubEnv("JWT_SECRET", "test-secret"));
    afterEach(() => vi.unstubAllEnvs());

    it.each([
      ["expired", [{ user_id: "user-1" }], false],
      ["revoked, or its account is gone", [], true],
    ])("reports a session that was %s", async (_name, rows, revoked) => {
      const cookie = await lastSession();
      mocks.sql.mockResolvedValueOnce(rows);

      const response = await get(cookie);

      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toMatchObject({ revoked });
      expect(mocks.sql.mock.lastCall?.slice(1)).toEqual(["user-1", 3]);
    });

    it("answers nothing about an account the browser can't prove it used", async () => {
      const forged = jwt.sign({ user_id: "user-2", session_version: 0 }, "other-secret", {
        audience: "oghma-last-session",
        issuer: "oghmanotes",
      });
      // a genuine session token isn't proof either, and the marker isn't a session
      const session = generateJWTToken({ user_id: "user-2", session_version: 0 });
      for (const token of ["", forged, session]) {
        const response = await get(`last-session=${token}`);
        await expect(response.json()).resolves.toMatchObject({ revoked: false });
      }
      expect(mocks.sql).not.toHaveBeenCalled();
      expect(verifyJWTToken((await lastSession()).split("=")[1])).toBeNull();
    });
  });

  it("returns 503 when profile lookup prevents identity verification", async () => {
    mocks.auth.mockResolvedValue({
      user: { id: "user-1", email: "person@example.com", name: "Person" },
    });
    mocks.validateSession.mockResolvedValue({
      user_id: "user-1",
      email: "person@example.com",
      session_version: 0,
    });
    mocks.sql.mockRejectedValue(new Error("database unavailable"));

    const response = await GET(
      new NextRequest("http://localhost/api/auth/me", {
        headers: {
          Cookie: "session=revoked; __Secure-authjs.session-token.0=revoked",
        },
      }),
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "Unable to verify session",
    });
  });
});
