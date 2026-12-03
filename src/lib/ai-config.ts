// LLM provider config — generic OpenAI-compatible client via @openrouter/ai-sdk-provider.
// works against any OpenAI-compat endpoint (OpenRouter, SiliconFlow, Moonshot, OpenAI direct).
// reasoning is OR-specific: passes through to the provider when LLM_API_URL points at OR,
// silently ignored elsewhere (matches prior behaviour with Moonshot's `thinking` param).

import { createOpenRouter } from "@openrouter/ai-sdk-provider";

const DEFAULT_LLM_TIMEOUT_MS = 300_000;
const DEFAULT_LLM_MAX_TOKENS = 8_192;
const DEFAULT_LLM_MAX_TOOL_STEPS = 10;
const DEFAULT_COHERE_TIMEOUT_MS = 8_000;
const DEFAULT_LLM_MODEL = "deepseek/deepseek-v4-flash";
const DEFAULT_LLM_REASONING_EFFORT = "high";
const DEFAULT_RERANK_TOP_N = 5;
const DEFAULT_RERANK_MIN_RELEVANCE = 0.25;
const DEFAULT_CHAT_MAX_DISTANCE = 0.75;
const DEFAULT_EMBEDDING_BATCH_SIZE = 96;
const DEFAULT_RAG_CHUNK_SIZE = 500;

export type LlmThinkingMode = "auto" | "off";

export type LlmReasoningEffort =
  | "xhigh"
  | "high"
  | "medium"
  | "low"
  | "minimal";

export type LlmReasoningOptions =
  | { enabled: true; effort: LlmReasoningEffort }
  | { enabled: false; effort: "none" };

/** The small environment surface consumed by the LLM configuration helpers. */
export interface LlmEnvironment {
  readonly [name: string]: string | undefined;
  LLM_TIMEOUT_MS?: string;
  LLM_MODEL?: string;
  LLM_THINKING?: string;
  LLM_REASONING_EFFORT?: string;
  LLM_MAX_TOKENS?: string;
  LLM_MAX_TOOL_STEPS?: string;
  COHERE_TIMEOUT_MS?: string;
  RERANK_TOP_N?: string;
  RERANK_MIN_RELEVANCE?: string;
  CHAT_MAX_DISTANCE?: string;
  EMBEDDING_BATCH_SIZE?: string;
  RAG_CHUNK_SIZE?: string;
  LLM_API_KEY?: string;
  LLM_API_URL?: string;
}

function readBoundedInt(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  if (parsed > max) return max;
  return parsed;
}

function readBoundedFloat(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number.parseFloat(value ?? "");
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  if (parsed > max) return max;
  return parsed;
}

function normalizeThinkingMode(value: string | undefined): LlmThinkingMode {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "off" || normalized === "disabled") return "off";
  return "auto";
}

export function nextLlmThinkingMode(
  current: LlmThinkingMode,
): LlmThinkingMode {
  return current === "off" ? "auto" : "off";
}

export function getLlmTimeoutMs(env: LlmEnvironment = process.env): number {
  return readBoundedInt(
    env.LLM_TIMEOUT_MS,
    DEFAULT_LLM_TIMEOUT_MS,
    1_000,
    600_000,
  );
}

export function getLlmModel(env: LlmEnvironment = process.env): string {
  const trimmed = (env.LLM_MODEL ?? "").trim();
  return trimmed || DEFAULT_LLM_MODEL;
}

export function getLlmThinkingMode(
  env: LlmEnvironment = process.env,
): LlmThinkingMode {
  return normalizeThinkingMode(env.LLM_THINKING);
}

export function getLlmReasoningEffort(
  env: LlmEnvironment = process.env,
): LlmReasoningEffort {
  const normalized = (env.LLM_REASONING_EFFORT ?? "").trim().toLowerCase();
  if (
    normalized === "xhigh" ||
    normalized === "high" ||
    normalized === "medium" ||
    normalized === "low" ||
    normalized === "minimal"
  ) {
    return normalized;
  }
  return DEFAULT_LLM_REASONING_EFFORT;
}

// Map the user-facing On / Off setting to OpenRouter reasoning controls.
// Send an explicit boolean so models that reason by default also respect "off".
export function buildReasoningOptions(
  mode: LlmThinkingMode,
  effort: LlmReasoningEffort = DEFAULT_LLM_REASONING_EFFORT,
): LlmReasoningOptions {
  if (mode === "off") return { enabled: false, effort: "none" };
  return { enabled: true, effort };
}

export function getLlmMaxTokens(env: LlmEnvironment = process.env): number {
  return readBoundedInt(
    env.LLM_MAX_TOKENS,
    DEFAULT_LLM_MAX_TOKENS,
    128,
    32_768,
  );
}

export function getLlmMaxToolSteps(
  env: LlmEnvironment = process.env,
): number {
  return readBoundedInt(
    env.LLM_MAX_TOOL_STEPS,
    DEFAULT_LLM_MAX_TOOL_STEPS,
    1,
    200,
  );
}

export function getCohereTimeoutMs(
  env: LlmEnvironment = process.env,
): number {
  return readBoundedInt(
    env.COHERE_TIMEOUT_MS,
    DEFAULT_COHERE_TIMEOUT_MS,
    1_000,
    20_000,
  );
}

export function getRerankTopN(env: LlmEnvironment = process.env): number {
  return readBoundedInt(env.RERANK_TOP_N, DEFAULT_RERANK_TOP_N, 1, 100);
}

export function getRerankMinRelevance(
  env: LlmEnvironment = process.env,
): number {
  return readBoundedFloat(
    env.RERANK_MIN_RELEVANCE,
    DEFAULT_RERANK_MIN_RELEVANCE,
    0,
    1,
  );
}

export function getChatMaxDistance(
  env: LlmEnvironment = process.env,
): number {
  return readBoundedFloat(env.CHAT_MAX_DISTANCE, DEFAULT_CHAT_MAX_DISTANCE, 0, 1);
}

export function getEmbeddingBatchSize(
  env: LlmEnvironment = process.env,
): number {
  return readBoundedInt(env.EMBEDDING_BATCH_SIZE, DEFAULT_EMBEDDING_BATCH_SIZE, 1, 500);
}

export function getRagChunkSize(
  env: LlmEnvironment = process.env,
): number {
  return readBoundedInt(env.RAG_CHUNK_SIZE, DEFAULT_RAG_CHUNK_SIZE, 50, 4_000);
}

// only zero-retention endpoints that don't collect prompts. openrouter rejects
// the request when no provider for the model qualifies
export const OPENROUTER_PRIVACY = { zdr: true, data_collection: "deny" } as const;

function isOpenRouterUrl(baseURL: string | undefined): boolean {
  if (!baseURL) return true;
  try {
    return new URL(baseURL).hostname === "openrouter.ai";
  } catch {
    return false;
  }
}

export function createLlmProvider(
  env: LlmEnvironment = process.env,
  fetcher: typeof fetch = (...args) => fetch(...args),
) {
  const apiKey = (env.LLM_API_KEY ?? "").trim();
  if (!apiKey) return null;

  const baseURL = (env.LLM_API_URL ?? "").trim() || undefined;
  const timeoutMs = getLlmTimeoutMs(env);

  return createOpenRouter({
    apiKey,
    ...(baseURL && { baseURL }),
    // zero data retention is an account setting on openrouter too, but asking on
    // every request means a new key or model can't quietly drop it. other
    // openai-compatible hosts reject the unknown field, so it is openrouter only
    ...(isOpenRouterUrl(baseURL) && {
      extraBody: { provider: OPENROUTER_PRIVACY },
    }),
    fetch: (input, init) => {
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const signal = init?.signal
        ? AbortSignal.any([init.signal, timeoutSignal])
        : timeoutSignal;
      return fetcher(input, { ...init, signal });
    },
  });
}
