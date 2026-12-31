import { afterEach, describe, expect, it, vi } from "vitest";
import { generateText, streamText, tool } from "ai";
import { z } from "zod";
import { encrypt } from "@/lib/crypto";
import { PersonalAiError } from "@/lib/personal-ai-keys";
import { createUserLlm } from "@/lib/user-llm";
import { personalAiMessage, type PersonalAiServiceId } from "@/lib/personal-ai";
import { buildToolBudgetControls } from "@/lib/chat/tool-budget";
import { streamFinalAnswer } from "@/lib/chat/final-answer";
import {
  buildReasoningOptions,
  createLlmProvider,
  getLlmMaxToolSteps,
  getRagChunkSize,
  getLlmMaxTokens,
  getLlmModel,
  getLlmReasoningEffort,
  nextLlmThinkingMode,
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
    expect(getChatMaxDistance(env)).toBe(0.75);
    expect(getEmbeddingBatchSize(env)).toBe(96);
    expect(getRagChunkSize(env)).toBe(500);
  });

  it("falls back to defaults for invalid values", () => {
    const env = {
      LLM_TIMEOUT_MS: "nope",
      LLM_MAX_TOKENS: "-1",
      LLM_MAX_TOOL_STEPS: "0",
    };

    expect(getLlmTimeoutMs(env)).toBe(300_000);
    expect(getLlmMaxTokens(env)).toBe(8_192);
    expect(getLlmMaxToolSteps(env)).toBe(10);
    expect(getChatMaxDistance(env)).toBe(0.75);
    expect(getEmbeddingBatchSize(env)).toBe(96);
    expect(getRagChunkSize(env)).toBe(500);
  });

  it("clamps very large values to safe upper bounds", () => {
    const env = {
      LLM_TIMEOUT_MS: "9999999",
      LLM_MAX_TOKENS: "999999",
      LLM_MAX_TOOL_STEPS: "999",
      CHAT_MAX_DISTANCE: "2",
      EMBEDDING_BATCH_SIZE: "900",
      RAG_CHUNK_SIZE: "9999",
    };

    expect(getLlmTimeoutMs(env)).toBe(600_000);
    expect(getLlmMaxTokens(env)).toBe(32_768);
    expect(getLlmMaxToolSteps(env)).toBe(200);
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

describe("personal key generation", () => {
  const firstUser = "00000000-0000-4000-8000-000000000001";
  const secondUser = "00000000-0000-4000-8000-000000000002";
  const firstKey = "fixture-user-one";
  const secondKey = "fixture-user-two";
  const platformKey = "fixture-platform";

  function credentials(service: PersonalAiServiceId = "openrouter") {
    vi.stubEnv("SERVER_ENCRYPTION_SECRET", "fixture-encryption");
    vi.stubEnv("LLM_API_KEY", platformKey);
    vi.stubEnv("LLM_API_URL", "https://platform.example.test/v1");
    const keys = new Map([
      [firstUser, encrypt(firstKey, firstUser)],
      [secondUser, encrypt(secondKey, secondUser)],
    ]);
    db.sql.mockImplementation(async (strings: TemplateStringsArray | string, ...values: string[]) => {
      if (typeof strings === "string") return strings;
      if (strings.join("").includes("AS flagged")) {
        const [, userId, , ciphertext] = values;
        return keys.get(userId) === ciphertext ? [{ flagged: false }] : [];
      }
      if (strings.join("").includes("SELECT ai_service")) {
        // a null choice is an account from before there was one
        return [{ ai_service: service === "openrouter" ? null : service, [`${service}_key`]: keys.get(values[0]) ?? null }];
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
    await expect(result).rejects.toMatchObject({ message: personalAiMessage("openrouter", status), reason: status });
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
      expect(error).toMatchObject({ message: personalAiMessage("openrouter", 402), reason: 402 });
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  const anthropicReply = (content: object[], stop_reason: string) => Response.json({
    type: "message", id: "msg_fixture", role: "assistant", model: "claude-sonnet-5-6",
    content, stop_reason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
  });
  const openAiReply = () => Response.json({
    id: "resp_fixture", object: "response", created_at: 0, model: "gpt-6-luna", status: "completed", error: null,
    incomplete_details: null, usage: { input_tokens: 1, output_tokens: 1 },
    output: [{ type: "message", id: "msg_fixture", role: "assistant", content: [{ type: "output_text", text: "OK", annotations: [] }] }],
  });

  async function sentBody(service: "anthropic" | "openai", thinking: "auto" | "off") {
    credentials(service);
    const fetchMock = vi.fn<typeof fetch>(async () =>
      service === "anthropic" ? anthropicReply([{ type: "text", text: "OK" }], "end_turn") : openAiReply());
    vi.stubGlobal("fetch", fetchMock);
    const { model } = await createUserLlm(firstUser);
    if (!model) throw new Error("expected a model");
    const { text } = await generateText({
      model, prompt: "hello", maxOutputTokens: 1024, temperature: 1,
      providerOptions: { openrouter: { reasoning: buildReasoningOptions(thinking, "medium") } },
    });
    expect(text).toBe("OK");
    const [url, init] = fetchMock.mock.calls[0];
    return { url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) };
  }

  it("asks Anthropic for thinking in its own terms, with the owner's key and room to answer", async () => {
    const on = await sentBody("anthropic", "auto");
    expect(on.url).toBe("https://api.anthropic.com/v1/messages");
    expect(on.headers.get("x-api-key")).toBe(firstKey);
    expect(on.body).toMatchObject({
      model: "claude-sonnet-5-6", max_tokens: 25_000,
      thinking: { type: "adaptive", display: "summarized" }, output_config: { effort: "medium" },
    });
    // sonnet 5.6 rejects both of these
    expect(on.body).not.toHaveProperty("temperature");
    const off = await sentBody("anthropic", "off");
    expect(off.body.thinking).toMatchObject({ type: "adaptive" });
    expect(off.body.thinking).not.toHaveProperty("display");
    expect(off.body.output_config).toEqual({ effort: "low" });
  });

  it("asks OpenAI for reasoning in its own terms and not to store the reply", async () => {
    const on = await sentBody("openai", "auto");
    expect(on.url).toBe("https://api.openai.com/v1/responses");
    expect(on.headers.get("authorization")).toBe(`Bearer ${firstKey}`);
    expect(on.body).toMatchObject({ model: "gpt-6-luna", max_output_tokens: 25_000, store: false, reasoning: { effort: "medium" } });
    expect(on.body.reasoning).not.toHaveProperty("summary");
    expect((await sentBody("openai", "off")).body.reasoning).toEqual({ effort: "none" });
  });

  it("keeps an Anthropic turn valid when the tool budget runs out and the final answer drops the tools", async () => {
    credentials("anthropic");
    const thinking = { type: "thinking", thinking: "", signature: "fixture-signature" };
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (_url, init) => {
      bodies.push({ ...JSON.parse(String(init?.body)), beta: new Headers(init?.headers).get("anthropic-beta") });
      return bodies.length === 1
        ? anthropicReply([thinking, { type: "tool_use", id: "toolu_1", name: "lookup", input: {} }], "tool_use")
        : anthropicReply([{ type: "text", text: "Done" }], "end_turn");
    }));
    const { model } = await createUserLlm(firstUser);
    if (!model) throw new Error("expected a model");
    const budget = buildToolBudgetControls(1, {
      lookup: tool({ inputSchema: z.object({}), execute: async () => "found" }),
    }, () => false);
    const result = await generateText({ model, instructions: "Help.", prompt: "hello", ...budget });
    expect(result.text).toBe("Done");
    // the instructions change once the budget is spent, which Anthropic rejects unless told to drop the old thinking
    expect(bodies[1].system).not.toEqual(bodies[0].system);
    expect(JSON.stringify(bodies[1])).toContain('"drop_block"');

    bodies.length = 1;
    await streamFinalAnswer({
      model, instructions: "Help.", messages: [{ role: "user", content: "hello" }, ...result.steps[0].response.messages],
      maxOutputTokens: 1024, onTextDelta: () => {},
    }).catch(() => {});
    expect(bodies[1]).toMatchObject({ tools: [{ name: "lookup" }], tool_choice: { type: "none" } });
  });

  it.each([
    ["anthropic", 400, { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." }, 402],
    ["anthropic", 400, { type: "invalid_request_error", message: "You have reached your specified workspace API usage limits. You will regain access soon." }, 402],
    ["anthropic", 404, { type: "not_found_error", message: "model: claude-sonnet-5-6" }, 403],
    ["anthropic", 401, { type: "authentication_error", message: "invalid x-api-key" }, 401],
    ["openai", 429, { type: "insufficient_quota", code: "insufficient_quota", message: "You exceeded your current quota" }, 402],
    ["openai", 404, { type: "invalid_request_error", code: "model_not_found", message: "no access" }, 403],
    ["openrouter", 404, { code: 404, message: "No endpoints found that support this model." }, 403],
    ["openrouter", 403, { code: 403, message: "Key limit exceeded (total limit)." }, 402],
    ["openrouter", 403, { code: 403, message: "flagged", metadata: { reasons: ["violence"], flagged_input: "x" } }, "declined"],
    ["openrouter", 402, { code: 402, message: "budget", metadata: { limit_source: "openrouter_in_flight_budget" } }, "limited"],
    ["anthropic", 400, { type: "invalid_request_error", message: "prompt is too long" }, "failed"],
  ] as const)("explains a failing %s key (HTTP %s)", async (service, status, error, reason) => {
    credentials(service);
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ type: "error", error }, { status }));
    vi.stubGlobal("fetch", fetchMock);
    const { model } = await createUserLlm(firstUser);
    if (!model) throw new Error("expected a model");
    await expect(generateText({ model, prompt: "hello" })).rejects.toMatchObject({ message: personalAiMessage(service, reason) });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["openrouter", 429, { code: 429, message: "Provider returned error" }, "limited"],
    ["anthropic", 429, { type: "rate_limit_error", message: "slow down" }, "limited"],
    ["openai", 429, { type: "rate_limit_error", code: "rate_limit_exceeded", message: "slow down" }, "limited"],
    ["anthropic", 529, { type: "overloaded_error", message: "Overloaded" }, "failed"],
  ] as const)("retries a passing %s problem (HTTP %s), then says what it was", async (service, status, error, reason) => {
    credentials(service);
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ type: "error", error }, { status, headers: { "retry-after-ms": "1" } }));
    vi.stubGlobal("fetch", fetchMock);
    const { model } = await createUserLlm(firstUser);
    if (!model) throw new Error("expected a model");
    const thrown = await generateText({ model, prompt: "hello", maxRetries: 1 }).catch((caught: unknown) => caught);
    expect(PersonalAiError.from(thrown)?.message).toBe(personalAiMessage(service, reason));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
