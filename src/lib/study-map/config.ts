import { generateText } from "ai";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import {
  buildReasoningOptions,
  createLlmProvider,
  getLlmMaxTokens,
  getLlmReasoningEffort,
  getLlmThinkingMode,
} from "@/lib/ai-config";
import { readOpenRouterKeyStatus } from "@/lib/openrouter-key";

export type StudyClassifier = "jev" | "generative" | "mock";

export function studyClassifier(): StudyClassifier {
  const value = process.env.STUDY_CLASSIFIER_PROVIDER ?? "jev";
  if (value === "jev" || value === "generative" || value === "mock")
    return value;
  throw new Error("STUDY_CLASSIFIER_PROVIDER must be jev, generative, or mock");
}

export function isStudyMock(): boolean {
  if (studyClassifier() !== "mock") return false;
  const url = process.env.DATABASE_URL;
  if (!url)
    throw new Error("Study Map mock mode requires a disposable database");
  const parsed = new URL(url);
  if (
    !parsed.pathname.includes("e2e") ||
    !["localhost", "127.0.0.1", "::1", "postgres"].includes(parsed.hostname)
  ) {
    throw new Error(
      "Study Map mock mode is restricted to a local e2e database",
    );
  }
  return true;
}

export function jevApiKey(): string | undefined {
  const explicit =
    process.env.JEV_API_KEY?.trim() || process.env.OPENROUTER_API_KEY?.trim();
  if (explicit) return explicit;
  try {
    if (
      new URL(process.env.LLM_API_URL ?? "https://openrouter.ai/api/v1")
        .hostname === "openrouter.ai"
    ) {
      return process.env.LLM_API_KEY?.trim() || undefined;
    }
  } catch {
    /* invalid provider URLs do not select a credential */
  }
  return undefined;
}

export async function studyProviderStatus(
  userId: string,
  query?: Parameters<typeof readOpenRouterKeyStatus>[1],
) {
  const classifier = studyClassifier();
  const mock = classifier === "mock" && isStudyMock();
  const generationReady =
    mock || createLlmProvider() !== null || (await readOpenRouterKeyStatus(userId, query)).configured;
  return {
    classifier,
    ready:
      mock || (classifier === "jev" ? Boolean(jevApiKey()) : generationReady),
    generationReady,
  };
}

export async function generateStudyJson(
  prompt: string,
  model: LanguageModelV4 | null,
  signal?: AbortSignal,
): Promise<unknown> {
  signal?.throwIfAborted();
  if (!model)
    throw new Error(
      "Topic and paper generation needs a configured generative provider.",
    );
  // background extraction keeps reasoning on even when chat runs with it off:
  // with it off, gpt-6-luna drafts inside the JSON answer and restarts it mid-response
  const thinkingOff = getLlmThinkingMode() === "off";
  const reasoning = buildReasoningOptions(
    "auto",
    thinkingOff ? "low" : getLlmReasoningEffort(),
  );
  const result = await generateText({
    model,
    prompt,
    maxOutputTokens: getLlmMaxTokens(),
    abortSignal: signal,
    maxRetries: 1,
    providerOptions: {
      openrouter: { reasoning, response_format: { type: "json_object" } },
    },
  });
  signal?.throwIfAborted();
  if (result.finishReason === "length")
    throw new Error(
      "Generation exceeded the response limit. Select a smaller source or review it manually.",
    );
  try {
    return JSON.parse(result.text);
  } catch {
    throw new Error(
      "Generation returned invalid JSON. Review the material manually and try again.",
    );
  }
}
