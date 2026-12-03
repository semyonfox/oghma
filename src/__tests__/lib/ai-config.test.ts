import { afterEach, describe, expect, it, vi } from "vitest";
import { generateText, streamText } from "ai";
import { encrypt } from "@/lib/crypto";
import { createUserLlm } from "@/lib/user-llm";
import { openRouterKeyErrors } from "@/lib/openrouter-key-status";
import {
  buildReasoningOptions,
  createLlmProvider,
  getCohereTimeoutMs,
  getLlmMaxToolSteps,
  getRagChunkSize,
  getLlmMaxTokens,
  getLlmModel,
  getLlmReasoningEffort,
  nextLlmThinkingMode,
  getRerankMinRelevance,
  getRerankTopN,
  getChatMaxDistance,
  getEmbeddingBatchSize,
  getLlmThinkingMode,
  getLlmTimeoutMs,
} from "@/lib/ai-config";

const db = vi.hoisted(() => ({ sql: vi.fn() }));
vi.mock("@/database/pgsql", () => ({ default: db.sql }));

describe("ai-config", () => {
  it("uses sane defaults when env vars are missing", () => {
    const env = {};

    expect(getLlmTimeoutMs(env)).toBe(300_000);
    expect(getLlmMaxTokens(env)).toBe(8_192);
    expect(getLlmMaxToolSteps(env)).toBe(10);
    expect(getCohereTimeoutMs(env)).toBe(8_000);
    expect(getRerankTopN(env)).toBe(5);
    expect(getRerankMinRelevance(env)).toBe(0.25);
    expect(getChatMaxDistance(env)).toBe(0.75);
    expect(getEmbeddingBatchSize(env)).toBe(96);
    expect(getRagChunkSize(env)).toBe(500);
  });

  it("falls back to defaults for invalid values", () => {
    const env = {
      LLM_TIMEOUT_MS: "nope",
      LLM_MAX_TOKENS: "-1",
      LLM_MAX_TOOL_STEPS: "0",
      COHERE_TIMEOUT_MS: "0",
    };

    expect(getLlmTimeoutMs(env)).toBe(300_000);
    expect(getLlmMaxTokens(env)).toBe(8_192);
    expect(getLlmMaxToolSteps(env)).toBe(10);
    expect(getCohereTimeoutMs(env)).toBe(8_000);
    expect(getRerankTopN(env)).toBe(5);
    expect(getRerankMinRelevance(env)).toBe(0.25);
    expect(getChatMaxDistance(env)).toBe(0.75);
    expect(getEmbeddingBatchSize(env)).toBe(96);
    expect(getRagChunkSize(env)).toBe(500);
  });

  it("clamps very large values to safe upper bounds", () => {
    const env = {
      LLM_TIMEOUT_MS: "9999999",
      LLM_MAX_TOKENS: "999999",
      LLM_MAX_TOOL_STEPS: "999",
      COHERE_TIMEOUT_MS: "200000",
      RERANK_TOP_N: "25",
      RERANK_MIN_RELEVANCE: "2",
      CHAT_MAX_DISTANCE: "2",
      EMBEDDING_BATCH_SIZE: "900",
      RAG_CHUNK_SIZE: "9999",
    };

    expect(getLlmTimeoutMs(env)).toBe(600_000);
    expect(getLlmMaxTokens(env)).toBe(32_768);
    expect(getLlmMaxToolSteps(env)).toBe(200);
    expect(getCohereTimeoutMs(env)).toBe(20_000);
    expect(getRerankTopN(env)).toBe(25);
    expect(getRerankMinRelevance(env)).toBe(1);
    expect(getChatMaxDistance(env)).toBe(1);
    expect(getEmbeddingBatchSize(env)).toBe(500);
    expect(getRagChunkSize(env)).toBe(4_000);
  });

  it("reads the max tool step cap from env", () => {
    expect(
      getLlmMaxToolSteps({
        LLM_MAX_TOOL_STEPS: "75",
      }),
    ).toBe(75);
  });

  it("reads RAG environment overrides", () => {
    expect(
      getRerankTopN({
        RERANK_TOP_N: "8",
      }),
    ).toBe(8);
    expect(
      getRerankMinRelevance({
        RERANK_MIN_RELEVANCE: "0.15",
      }),
    ).toBe(0.15);
    expect(
      getChatMaxDistance({
        CHAT_MAX_DISTANCE: "0.61",
      }),
    ).toBe(0.61);
    expect(
      getEmbeddingBatchSize({
        EMBEDDING_BATCH_SIZE: "12",
      }),
    ).toBe(12);
    expect(
      getRagChunkSize({
        RAG_CHUNK_SIZE: "333",
      }),
    ).toBe(333);
  });

  it("returns the model from env or default", () => {
    expect(
      getLlmModel({
        LLM_MODEL: "deepseek/deepseek-v4-flash",
      }),
    ).toBe("deepseek/deepseek-v4-flash");
    expect(getLlmModel({ LLM_MODEL: "" })).toBe(
      "deepseek/deepseek-v4-flash",
    );
    expect(getLlmModel({})).toBe(
      "deepseek/deepseek-v4-flash",
    );
  });

  it("uses high reasoning by default and validates overrides", () => {
    expect(getLlmReasoningEffort({})).toBe("high");
    expect(
      getLlmReasoningEffort({
        LLM_REASONING_EFFORT: " high ",
      }),
    ).toBe("high");
    expect(
      getLlmReasoningEffort({
        LLM_REASONING_EFFORT: "xhigh",
      }),
    ).toBe("xhigh");
    expect(
      getLlmReasoningEffort({
        LLM_REASONING_EFFORT: "unsupported",
      }),
    ).toBe("high");
  });

  it("resolves thinking mode defaults and aliases", () => {
    expect(getLlmThinkingMode({})).toBe("auto");
    expect(
      getLlmThinkingMode({
        LLM_THINKING: "enabled",
      }),
    ).toBe("auto");
    expect(
      getLlmThinkingMode({
        LLM_THINKING: "disabled",
      }),
    ).toBe("off");
    expect(
      getLlmThinkingMode({
        LLM_THINKING: "off",
      }),
    ).toBe("off");
  });

  it("maps thinking mode to OpenRouter reasoning effort", () => {
    expect(buildReasoningOptions("auto")).toEqual({
      enabled: true,
      effort: "high",
    });
    expect(buildReasoningOptions("auto", "high")).toEqual({
      enabled: true,
      effort: "high",
    });
    expect(buildReasoningOptions("off", "high")).toEqual({
      enabled: false,
      effort: "none",
    });
  });

  it("toggles thinking on and off", () => {
    expect(nextLlmThinkingMode("auto")).toBe("off");
    expect(nextLlmThinkingMode("off")).toBe("auto");
  });

  it("returns null provider when no API key is set", () => {
    expect(createLlmProvider({})).toBeNull();
    expect(
      createLlmProvider({ LLM_API_KEY: "" }),
    ).toBeNull();
    expect(
      createLlmProvider({ LLM_API_KEY: "  " }),
    ).toBeNull();
  });

  it("creates provider when LLM_API_KEY is set", () => {
    const p = createLlmProvider({
      LLM_API_KEY: "sk-test",
    });
    expect(p).not.toBeNull();
  });

  describe("zero data retention", () => {
    afterEach(() => vi.unstubAllGlobals());

    async function requestBody(env: Record<string, string>) {
      let body: unknown;
      vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => {
        body = JSON.parse(String(init?.body));
        throw new Error("stop");
      }));
      const provider = createLlmProvider(env);
      await generateText({ model: provider!("some/model"), prompt: "hi", maxRetries: 0 }).catch(() => {});
      return body as Record<string, unknown>;
    }

    it("asks openrouter for zero retention on every request", async () => {
      const body = await requestBody({ LLM_API_KEY: "sk-test" });
      expect(body.provider).toEqual({ zdr: true, data_collection: "deny" });
      const explicit = await requestBody({ LLM_API_KEY: "sk-test", LLM_API_URL: "https://openrouter.ai/api/v1" });
      expect(explicit.provider).toEqual({ zdr: true, data_collection: "deny" });
    });

    it("leaves the field off for other hosts", async () => {
      const body = await requestBody({ LLM_API_KEY: "sk-test", LLM_API_URL: "https://llm.example.com/v1" });
      expect(body).not.toHaveProperty("provider");
    });
  });
});

describe("personal OpenRouter generation", () => {
  const firstUser = "00000000-0000-4000-8000-000000000001";
  const secondUser = "00000000-0000-4000-8000-000000000002";
  const firstKey = "fixture-user-one";
  const secondKey = "fixture-user-two";
  const platformKey = "fixture-platform";

  function credentials() {
    vi.stubEnv("SERVER_ENCRYPTION_SECRET", "fixture-encryption");
    vi.stubEnv("LLM_API_KEY", platformKey);
    vi.stubEnv("LLM_API_URL", "https://platform.example.test/v1");
    const keys = new Map([
      [firstUser, encrypt(firstKey, firstUser)],
      [secondUser, encrypt(secondKey, secondUser)],
    ]);
    db.sql.mockImplementation(async (strings: TemplateStringsArray, userId: string, ciphertext?: string) => {
      if (strings.join("").includes("AS flagged")) {
        return keys.get(userId) === ciphertext ? [{ flagged: false }] : [];
      }
      if (strings.join("").includes("SELECT openrouter_key")) {
        return [{ openrouter_key: keys.get(userId) ?? null }];
      }
      return [];
    });
    return keys;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    db.sql.mockReset();
  });

  it("uses each owner's key and zero retention concurrently, then uses the platform after removal", async () => {
    const keys = credentials();
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({
      choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
    }));
    vi.stubGlobal("fetch", fetchMock);

    async function generate(userId: string) {
      const { model } = await createUserLlm(userId);
      if (!model) throw new Error("expected a model");
      return (await generateText({ model, prompt: userId })).text;
    }

    expect(await Promise.all([generate(firstUser), generate(secondUser)])).toEqual(["OK", "OK"]);
    expect(fetchMock.mock.calls).toHaveLength(2);
    const byPrompt = new Map(fetchMock.mock.calls.map(([url, init]) => {
      const body = JSON.parse(String(init?.body));
      return [body.messages[0].content, { url, init, body }];
    }));
    for (const [userId, key] of [[firstUser, firstKey], [secondUser, secondKey]]) {
      const request = byPrompt.get(userId);
      expect(request?.url).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect(new Headers(request?.init?.headers).get("authorization")).toBe(`Bearer ${key}`);
      expect(request?.init?.redirect).toBe("error");
      expect(request?.body.provider).toEqual({ zdr: true, data_collection: "deny" });
    }
    keys.delete(firstUser);
    expect(await generate(firstUser)).toBe("OK");
    const [url, init] = fetchMock.mock.calls[2];
    expect(url).toBe("https://platform.example.test/v1/chat/completions");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${platformKey}`);
  });

  it("stops using a key removed after the generation started", async () => {
    const keys = credentials();
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    const { model } = await createUserLlm(firstUser);
    if (!model) throw new Error("expected a model");
    keys.delete(firstUser);
    await expect(generateText({ model, prompt: "hello", maxRetries: 0 })).rejects.toMatchObject({ statusCode: 409 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([401, 402] as const)("fails closed and drops provider details for HTTP %s", async (status) => {
    credentials();
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({
      error: { code: status, message: `Bearer ${firstKey}` },
    }, { status }));
    vi.stubGlobal("fetch", fetchMock);
    const { model } = await createUserLlm(firstUser);
    if (!model) throw new Error("expected a model");
    const result = generateText({ model, prompt: "hello" });
    await expect(result).rejects.toMatchObject({ message: openRouterKeyErrors[status], providerStatus: status });
    await expect(result).rejects.not.toHaveProperty("cause");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("authorization")).toBe(`Bearer ${firstKey}`);
  });

  it("sanitises 402 errors delivered in a successful streaming response", async () => {
    credentials();
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(
      `data: ${JSON.stringify({ error: { code: 402, message: `Bearer ${firstKey}` } })}\n\ndata: [DONE]\n\n`,
      { headers: { "content-type": "text/event-stream" } },
    ));
    vi.stubGlobal("fetch", fetchMock);
    const { model } = await createUserLlm(firstUser);
    if (!model) throw new Error("expected a model");
    const failures: unknown[] = [];
    const result = streamText({
      model,
      prompt: "hello",
      onError: ({ error }) => { failures.push(error); },
    });
    for await (const part of result.fullStream) {
      if (part.type === "error") failures.push(part.error);
    }
    expect(failures.length).toBeGreaterThan(0);
    for (const error of failures) {
      expect(error).toMatchObject({ message: openRouterKeyErrors[402], providerStatus: 402 });
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
