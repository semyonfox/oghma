import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModelV4, LanguageModelV4CallOptions } from "@ai-sdk/provider";
import { APICallError, generateText, wrapLanguageModel } from "ai";
import { z } from "zod";
import { createLlmProvider, getLlmModel, withLlmTimeout } from "@/lib/ai-config";
import { ApiError } from "@/lib/api-errors";
import logger from "@/lib/logger";
import {
  personalAiMessage,
  personalAiServices,
  personalAiFailure,
  type PersonalAiServiceId,
} from "@/lib/personal-ai";
import {
  currentKeyState,
  loadActiveKey,
  loadSavedKey,
  markKeyVerified,
  PersonalAiError,
  readKey,
  recordKeyResult,
  saveVerifiedKey,
} from "@/lib/personal-ai-keys";

const KEY_TEST_TIMEOUT_MS = 30_000;

export function createPlatformLlm() {
  const provider = createLlmProvider();
  return { model: provider?.(getLlmModel()) ?? null, personal: false };
}

// callers describe reasoning the OpenRouter way. this is what they asked for, read back
// so it can be put in another service's terms
const askedSchema = z.object({
  reasoning: z.object({
    enabled: z.boolean(),
    effort: z.enum(["xhigh", "high", "medium", "low", "minimal", "none"]),
  }).optional(),
  response_format: z.object({ type: z.literal("json_object") }).optional(),
}).catch({});

function raisedLimit(service: PersonalAiServiceId, params: LanguageModelV4CallOptions) {
  return Math.max(params.maxOutputTokens ?? 0, personalAiServices[service].minOutputTokens);
}

function forAnthropic(params: LanguageModelV4CallOptions): LanguageModelV4CallOptions {
  const { reasoning } = askedSchema.parse(params.providerOptions?.openrouter ?? {});
  const thinking = reasoning?.enabled === true;
  // sonnet 5.6 can't turn thinking off, so off means its lowest effort with nothing shown
  const effort = !thinking || reasoning.effort === "minimal" || reasoning.effort === "none" ? "low" : reasoning.effort;
  // a request that replays tool calls has to declare those tools, and the final answer sends none
  const replayed = params.tools?.length ? [] : params.prompt.flatMap((message) =>
    message.role === "assistant" ? message.content.flatMap((part) => part.type === "tool-call" ? [part.toolName] : []) : [],
  );
  return {
    ...params,
    // a conversation has to end with the user, and a turn that stopped without an answer doesn't
    ...(params.prompt.at(-1)?.role === "assistant" && {
      prompt: [...params.prompt, { role: "user" as const, content: [{ type: "text" as const, text: "Continue." }] }],
    }),
    ...(replayed.length > 0 && {
      tools: [...new Set(replayed)].map((name) => ({ type: "function" as const, name, inputSchema: { type: "object" as const } })),
      toolChoice: { type: "none" as const },
    }),
    temperature: undefined,
    maxOutputTokens: raisedLimit("anthropic", params),
    providerOptions: {
      anthropic: { thinking: { type: "adaptive", ...(thinking && { display: "summarized" }) }, effort },
    },
  };
}

function forOpenAi(params: LanguageModelV4CallOptions): LanguageModelV4CallOptions {
  const { reasoning, response_format } = askedSchema.parse(params.providerOptions?.openrouter ?? {});
  const effort = !reasoning || reasoning.effort === "minimal" ? "low" : reasoning.effort;
  return {
    ...params,
    ...(response_format && { responseFormat: { type: "json" as const } }),
    temperature: undefined,
    maxOutputTokens: raisedLimit("openai", params),
    providerOptions: {
      openai: {
        reasoningEffort: effort,
        // summaries fail for accounts that haven't verified their identity with OpenAI
        reasoningSummary: null,
        // responses are otherwise stored for 30 days
        store: false,
        strictJsonSchema: false,
      },
    },
  };
}

function serviceModel(service: PersonalAiServiceId, send: typeof fetch): LanguageModelV4 {
  const { baseUrl, model } = personalAiServices[service];
  // the SDK and its error objects only ever see this placeholder
  const apiKey = "personal";
  if (service === "anthropic" && model) {
    return createAnthropic({ apiKey, baseURL: baseUrl, fetch: withLlmTimeout(send) })(model.id);
  }
  if (service === "openai" && model) {
    return createOpenAI({ apiKey, baseURL: baseUrl, fetch: withLlmTimeout(send) }).responses(model.id);
  }
  const provider = createLlmProvider({ ...process.env, LLM_API_KEY: apiKey, LLM_API_URL: baseUrl }, send);
  if (!provider) throw new Error("Personal OpenRouter provider is unavailable");
  return provider(getLlmModel());
}

function keyedFetch(service: PersonalAiServiceId, getKey: () => string | Promise<string>): typeof fetch {
  const { endpoint, authHeader, name } = personalAiServices[service];
  return async (input, init) => {
    if (input !== endpoint) throw new ApiError(502, `Unexpected ${name} request destination.`);
    const headers = new Headers(init?.headers);
    headers.set(...authHeader(await getKey()));
    return fetch(input, { ...init, headers, redirect: "error", cache: "no-store" });
  };
}

/**
 * SDK errors can include the provider's raw response body and request details, so only the reason survives.
 * one worth retrying stays an SDK error, which is how the SDK knows to try again
 */
function cleanError(service: PersonalAiServiceId, error: unknown): Error {
  if (error instanceof ApiError) return error;
  const { name, endpoint } = personalAiServices[service];
  if (error instanceof DOMException && error.name === "AbortError") {
    return new DOMException(`${name} request aborted`, "AbortError");
  }
  const apiError = APICallError.isInstance(error) ? error : null;
  const failure = new PersonalAiError(service, personalAiFailure(service, apiError?.statusCode, apiError ? apiError.data : error));
  if (!apiError?.isRetryable || (failure.reason !== "limited" && failure.reason !== "failed")) return failure;
  return new APICallError({
    message: failure.message,
    url: endpoint,
    requestBodyValues: undefined,
    statusCode: apiError.statusCode,
    isRetryable: true,
    cause: failure,
  });
}

export async function createUserLlm(userId: string) {
  const saved = await loadActiveKey(userId);
  if (!saved) return createPlatformLlm();
  const { service } = saved;
  const { name } = personalAiServices[service];

  const handleError = async (error: unknown) => {
    const cleaned = cleanError(service, error);
    if (cleaned instanceof PersonalAiError && typeof cleaned.reason === "number") {
      await recordKeyResult(saved, cleaned.reason).catch(() => {
        logger.warn("Could not record a personal AI key failure", { service });
      });
    }
    return cleaned;
  };

  let flagged = false;
  const send = keyedFetch(service, async () => {
    // a key removed or replaced mid-generation must stop being billed at the next step
    const state = await currentKeyState(saved);
    if (!state) throw new ApiError(409, `Your ${name} key changed or was removed. Try again.`);
    flagged = state.flagged;
    return readKey(saved);
  });

  return {
    personal: true,
    model: wrapLanguageModel({
      model: serviceModel(service, async (input, init) => {
        const response = await send(input, init);
        // a key that works again (topped up, limit reset) shouldn't stay blocked until a manual test
        if (response.ok && flagged) {
          await recordKeyResult(saved, null).catch(() => {
            logger.warn("Could not clear a personal AI key failure", { service });
          });
        }
        return response;
      }),
      middleware: {
        specificationVersion: "v4",
        transformParams: async ({ params }) =>
          service === "anthropic" ? forAnthropic(params) : service === "openai" ? forOpenAi(params) : params,
        async wrapGenerate({ doGenerate }) {
          try {
            const result = await doGenerate();
            if (result.finishReason.unified === "content-filter") throw new PersonalAiError(service, "declined");
            return result;
          } catch (error) {
            throw await handleError(error);
          }
        },
        async wrapStream({ doStream }) {
          try {
            const result = await doStream();
            return {
              ...result,
              stream: result.stream.pipeThrough(new TransformStream({
                async transform(part, controller) {
                  if (part.type === "error") {
                    controller.enqueue({ type: "error", error: await handleError(part.error) });
                  } else if (part.type === "finish" && part.finishReason.unified === "content-filter") {
                    controller.enqueue({ type: "error", error: new PersonalAiError(service, "declined") });
                  } else {
                    controller.enqueue(part);
                  }
                },
              })),
            };
          } catch (error) {
            throw await handleError(error);
          }
        },
      },
    }),
  };
}

/** one tiny real request, so an account without credit or access to the model fails here and not mid-chat */
async function testKey(service: PersonalAiServiceId, key: string): Promise<PersonalAiError | null> {
  try {
    await generateText({
      model: serviceModel(service, keyedFetch(service, () => key)),
      prompt: "Reply with OK.",
      maxOutputTokens: 16,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(KEY_TEST_TIMEOUT_MS),
      providerOptions: { openai: { store: false } },
    });
    return null;
  } catch (error) {
    const cleaned = cleanError(service, error);
    const failure = PersonalAiError.from(cleaned);
    if (failure && failure.reason !== "failed") return failure;
    const answered = APICallError.isInstance(error) && error.statusCode !== undefined && !error.isRetryable;
    throw new ApiError(502, personalAiMessage(service, answered ? "refused" : "busy"));
  }
}

export async function savePersonalKey(userId: string, service: PersonalAiServiceId, key: string) {
  const failure = await testKey(service, key);
  if (failure) throw failure;
  await saveVerifiedKey(userId, service, key);
}

export async function testSavedKey(userId: string, service: PersonalAiServiceId) {
  const saved = await loadSavedKey(userId, service);
  const failure = await testKey(service, readKey(saved));
  if (failure?.reason === "limited") throw failure;
  if (typeof failure?.reason === "number") await recordKeyResult(saved, failure.reason);
  else await markKeyVerified(saved);
}
