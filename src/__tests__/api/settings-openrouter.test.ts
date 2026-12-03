import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { DELETE, GET, POST, PUT } from "@/app/api/settings/openrouter/route";
import { decrypt } from "@/lib/crypto";

const mocks = vi.hoisted(() => ({
  sql: vi.fn(),
  validateSession: vi.fn(),
  checkRateLimit: vi.fn(),
}));
vi.mock("@/database/pgsql", () => ({ default: mocks.sql }));
vi.mock("@/lib/auth/session", () => ({ validateSession: mocks.validateSession }));
vi.mock("@/lib/rate-limiter", () => ({ checkRateLimit: mocks.checkRateLimit }));

const key = "fixture-personal-key";
const userId = "00000000-0000-4000-8000-000000000001";
const otherUser = "00000000-0000-4000-8000-000000000002";
const verifiedAt = new Date("2026-12-01T10:00:00Z");
const fetchMock = vi.fn<typeof fetch>();

function request(method: string, body?: unknown, origin = "https://oghma.test") {
  return new NextRequest("https://oghma.test/api/settings/openrouter", {
    method,
    headers: { origin, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("OpenRouter key settings", () => {
  let ciphertext: string | null;
  let errorStatus: number | null;
  let verifyDate: Date | null;
  let sessionUser: string;

  beforeEach(() => {
    ciphertext = null;
    errorStatus = null;
    verifyDate = null;
    sessionUser = userId;
    vi.clearAllMocks();
    vi.stubEnv("SERVER_ENCRYPTION_SECRET", "fixture-encryption");
    vi.stubGlobal("fetch", fetchMock);
    mocks.validateSession.mockImplementation(async () => ({ user_id: sessionUser }));
    mocks.checkRateLimit.mockResolvedValue(null);
    mocks.sql.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = strings.join("?");
      if (values[0] === otherUser) return [];
      if (query.includes("SET openrouter_key = ?")) {
        expect(values[1]).toBe(userId);
        if (typeof values[0] !== "string") throw new Error("expected ciphertext");
        ciphertext = values[0];
        verifyDate = verifiedAt;
        errorStatus = null;
      } else if (query.includes("SET openrouter_key_error = ?")) {
        expect(values.slice(2)).toEqual([userId, ciphertext]);
        errorStatus = typeof values[0] === "number" ? values[0] : null;
      } else if (query.includes("SET openrouter_key = NULL")) {
        expect(values[0]).toBe(userId);
        ciphertext = null;
        verifyDate = null;
        errorStatus = null;
      }
      return ciphertext ? [{
        openrouter_key: ciphertext,
        openrouter_key_verified_at: verifyDate,
        openrouter_key_error: errorStatus,
      }] : [];
    });
    fetchMock.mockImplementation(async () => Response.json({
      data: { label: "fixture-person...key", limit_remaining: null },
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("saves encrypted and returns only metadata on save, read, test and remove", async () => {
    const configured = { configured: true, lastVerifiedAt: verifiedAt.toISOString(), status: "verified" };
    const cleared = { configured: false, lastVerifiedAt: null, status: "not-configured" };
    const saved = await PUT(request("PUT", { key }));
    expect(saved.headers.get("cache-control")).toBe("no-store");
    expect(await saved.json()).toEqual(configured);
    const stored = ciphertext;
    if (!stored) throw new Error("expected ciphertext");
    expect(stored).not.toContain(key);
    expect(decrypt(stored, userId)).toBe(key);
    expect(() => decrypt(stored, otherUser)).toThrow();
    expect(await (await GET(request("GET"))).json()).toEqual(configured);

    sessionUser = otherUser;
    expect(await (await GET(request("GET"))).json()).toEqual(cleared);
    sessionUser = userId;

    expect(await (await POST(request("POST"))).json()).toEqual(configured);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchMock.mock.calls) {
      expect(url).toBe("https://openrouter.ai/api/v1/key");
      expect(init?.redirect).toBe("error");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${key}`);
    }

    expect(await (await DELETE(request("DELETE"))).json()).toEqual(cleared);
    expect(await (await GET(request("GET"))).json()).toEqual(cleared);
  });

  it("keeps the existing key when OpenRouter rejects a replacement and reports a later failed test", async () => {
    await PUT(request("PUT", { key }));
    const saved = ciphertext;
    fetchMock.mockImplementation(async () => Response.json({
      error: { message: "provider-reflected-fixture-value" },
    }, { status: 401 }));
    const badSave = await PUT(request("PUT", { key: "rejected-fixture-value" }));
    expect(badSave.status).toBe(422);
    expect(await badSave.text()).not.toContain("fixture-value");
    expect(ciphertext).toBe(saved);
    expect(await (await POST(request("POST"))).json()).toEqual({
      configured: true, lastVerifiedAt: verifiedAt.toISOString(), status: "invalid",
    });
  });

  it("requires authentication and applies CSRF and rate limits before contacting OpenRouter", async () => {
    mocks.validateSession.mockResolvedValueOnce(null);
    expect((await PUT(request("PUT", { key }))).status).toBe(401);

    vi.stubEnv("NODE_ENV", "production");
    expect((await PUT(request("PUT", { key }, "https://untrusted.test"))).status).toBe(403);

    mocks.checkRateLimit.mockResolvedValueOnce(new NextResponse(null, { status: 429 }));
    expect((await POST(request("POST"))).status).toBe(429);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith("openrouter-key", userId);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
