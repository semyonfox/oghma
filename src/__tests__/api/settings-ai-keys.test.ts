import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { DELETE, GET, PATCH, POST, PUT } from "@/app/api/settings/ai-keys/route";
import { decrypt, encrypt } from "@/lib/crypto";
import { personalAiMessage, personalAiStateSchema } from "@/lib/personal-ai";

const mocks = vi.hoisted(() => ({
  sql: vi.fn(),
  validateSession: vi.fn(),
  checkRateLimit: vi.fn(),
}));
vi.mock("@/database/pgsql", () => ({ default: mocks.sql }));
vi.mock("@/lib/auth/session", () => ({ validateSession: mocks.validateSession }));
vi.mock("@/lib/rate-limiter", () => ({ checkRateLimit: mocks.checkRateLimit }));

const key = "sk-ant-fixture";
const userId = "00000000-0000-4000-8000-000000000001";
const fetchMock = vi.fn<typeof fetch>();

function request(method: string, body?: unknown, origin = "https://oghma.test") {
  return new NextRequest("https://oghma.test/api/settings/ai-keys", {
    method,
    headers: { origin, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const state = async (response: Response) => personalAiStateSchema.parse(await response.json());

describe("AI key settings", () => {
  let row: Record<string, unknown>;

  beforeEach(() => {
    row = { ai_service: null };
    vi.clearAllMocks();
    vi.stubEnv("SERVER_ENCRYPTION_SECRET", "fixture-encryption");
    vi.stubGlobal("fetch", fetchMock);
    mocks.validateSession.mockResolvedValue({ user_id: userId });
    mocks.checkRateLimit.mockResolvedValue(null);
    // one login row. column names arrive as sql("name"), so put them back into the text first
    mocks.sql.mockImplementation((strings: TemplateStringsArray | string, ...values: unknown[]) => {
      if (typeof strings === "string") return { column: strings };
      const inputs: unknown[] = [];
      const query = strings.reduce((text, part, index) => {
        const value = values[index - 1];
        if (value && typeof value === "object" && "column" in value) return `${text}${String(value.column)}${part}`;
        inputs.push(value);
        return `${text}?${part}`;
      });
      const [assignments, where] = query.split("WHERE");
      const inWhere = inputs.slice(assignments.split("?").length - 1);
      const guard = /user_id = \?::uuid AND (\w+) = \?/.exec(where);
      if (guard && row[guard[1]] !== inWhere[1]) return Promise.resolve([]);
      let used = 0;
      for (const [, name, value] of assignments.split("SET")[1]?.matchAll(/(\w+) = (\?|NULL|NOW\(\)|CASE)/g) ?? []) {
        if (value === "?") row[name] = inputs[used++];
        else if (value === "CASE") row[name] = (row[name] ?? "openrouter") === inputs[used] ? inputs[used + 1] : row[name];
        else row[name] = value === "NULL" ? null : new Date("2026-12-01T10:00:00Z");
      }
      return Promise.resolve([row]);
    });
    fetchMock.mockImplementation(async () => Response.json({
      type: "message", id: "msg_fixture", role: "assistant", model: "claude-sonnet-5-6",
      content: [{ type: "text", text: "OK" }], stop_reason: "end_turn", stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("tests a key with one tiny request to its model, saves it encrypted and starts using it", async () => {
    const saved = await PUT(request("PUT", { service: "anthropic", key }));
    expect(saved.headers.get("cache-control")).toBe("no-store");
    const text = await saved.text();
    expect(text).not.toContain(key);
    expect(personalAiStateSchema.parse(JSON.parse(text))).toMatchObject({ active: "anthropic", keys: { anthropic: { failure: null } } });
    expect(row.anthropic_key).not.toContain(key);
    expect(decrypt(String(row.anthropic_key), userId)).toBe(key);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("x-api-key")).toBe(key);
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: "claude-sonnet-5-6", max_tokens: 16 });
  });

  it("keeps using an OpenRouter key saved before there was a choice, and switches without retyping keys", async () => {
    row.openrouter_key = "saved-earlier";
    row.openrouter_key_verified_at = null;
    row.openrouter_key_error = null;
    expect((await state(await GET(request("GET")))).active).toBe("openrouter");

    await PUT(request("PUT", { service: "anthropic", key }));
    expect((await state(await PATCH(request("PATCH", { active: "oghmanotes" })))).active).toBe("oghmanotes");
    expect((await state(await PATCH(request("PATCH", { active: "anthropic" })))).active).toBe("anthropic");
    expect((await PATCH(request("PATCH", { active: "openai" }))).status).toBe(404);

    // removing the one in use must not start spending the other saved key
    const removed = await state(await DELETE(request("DELETE", { service: "anthropic" })));
    expect(removed).toMatchObject({ active: "oghmanotes", keys: { anthropic: null, openrouter: { failure: null } } });
    expect(row.anthropic_key).toBeNull();
  });

  it("does not report a test result for a key removed while the request was in flight", async () => {
    await PUT(request("PUT", { service: "anthropic", key }));
    fetchMock.mockImplementationOnce(async () => {
      await DELETE(request("DELETE", { service: "anthropic" }));
      return Response.json({ type: "error", error: { type: "authentication_error", message: "Invalid" } }, { status: 401 });
    });
    const result = await POST(request("POST", { service: "anthropic" }));
    expect(result.status).toBe(409);
    expect((await state(await GET(request("GET")))).keys.anthropic).toBeNull();
  });

  it("says why a key can't be used, keeps the old one and hides the provider's reply", async () => {
    await PUT(request("PUT", { service: "anthropic", key }));
    const before = row.anthropic_key;
    fetchMock.mockImplementation(async () => Response.json({
      type: "error", error: { type: "invalid_request_error", message: `Your credit balance is too low to access the Anthropic API. ${key}` },
    }, { status: 400 }));
    const refused = await PUT(request("PUT", { service: "anthropic", key: "sk-ant-replacement" }));
    expect(refused.status).toBe(402);
    const body = await refused.text();
    expect(JSON.parse(body)).toMatchObject({ error: personalAiMessage("anthropic", 402) });
    expect(body).not.toContain(key);
    expect(row.anthropic_key).toBe(before);

    expect((await state(await POST(request("POST", { service: "anthropic" })))).keys.anthropic).toMatchObject({ failure: 402 });

    fetchMock.mockImplementation(async () => Response.json({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, { status: 529 }));
    expect(await (await POST(request("POST", { service: "anthropic" }))).json()).toMatchObject({ error: personalAiMessage("anthropic", "busy") });
  });

  it("does not mark a saved key as working when the service declines the test", async () => {
    row.openrouter_key = encrypt("fixture", userId);
    row.openrouter_key_error = 402;
    fetchMock.mockResolvedValueOnce(Response.json({
      error: { code: 403, message: "flagged", metadata: { flagged_input: "fixture" } },
    }, { status: 403 }));
    const result = await POST(request("POST", { service: "openrouter" }));
    expect(result.status).toBe(422);
    expect((await state(await GET(request("GET")))).keys.openrouter).toEqual({ failure: 402, lastVerifiedAt: null });
  });

  it("never sends a key to another company or before sign-in, CSRF and rate limits", async () => {
    expect((await PUT(request("PUT", { service: "openai", key }))).status).toBe(400);
    expect((await PUT(request("PUT", { service: "https://untrusted.test", key }))).status).toBe(400);

    mocks.validateSession.mockResolvedValueOnce(null);
    expect((await PUT(request("PUT", { service: "anthropic", key }))).status).toBe(401);

    vi.stubEnv("NODE_ENV", "production");
    expect((await PUT(request("PUT", { service: "anthropic", key }, "https://untrusted.test"))).status).toBe(403);

    mocks.checkRateLimit.mockResolvedValueOnce(new NextResponse(null, { status: 429 }));
    expect((await POST(request("POST", { service: "anthropic" }))).status).toBe(429);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith("ai-key", userId);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
