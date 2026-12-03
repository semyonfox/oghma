import { APICallError, wrapLanguageModel } from "ai";
import { createLlmProvider, getLlmModel } from "@/lib/ai-config";
import { ApiError } from "@/lib/api-errors";
import logger from "@/lib/logger";
import {
  clearOpenRouterKeyFailure,
  currentOpenRouterKeyState,
  loadEncryptedOpenRouterKey,
  OPENROUTER_BASE_URL,
  openRouterAuthorization,
  personalOpenRouterKeyError,
  recordOpenRouterKeyFailure,
} from "@/lib/openrouter-key";

const COMPLETIONS_URL = `${OPENROUTER_BASE_URL}/chat/completions`;

function errorCode(value: unknown): unknown {
  return typeof value === "object" && value !== null && "code" in value
    ? value.code
    : undefined;
}

export function createPlatformLlm() {
  const provider = createLlmProvider();
  return { model: provider?.(getLlmModel()) ?? null, personal: false };
}

export async function createUserLlm(userId: string) {
  const ciphertext = await loadEncryptedOpenRouterKey(userId);
  if (!ciphertext) return createPlatformLlm();

  const sanitizeError = async (error: unknown) => {
    if (error instanceof ApiError) return error;
    if (error instanceof DOMException && error.name === "AbortError") {
      return new DOMException("OpenRouter request aborted", "AbortError");
    }
    const apiError = APICallError.isInstance(error) ? error : null;
    const failure =
      personalOpenRouterKeyError(apiError?.statusCode) ??
      personalOpenRouterKeyError(errorCode(apiError ? apiError.data : error));
    if (failure) {
      await recordOpenRouterKeyFailure(userId, ciphertext, failure).catch(() => {
        logger.warn("Could not record personal OpenRouter key failure");
      });
      return failure;
    }
    // SDK errors can include the provider's raw response body and request details
    return new APICallError({
      message: "OpenRouter could not generate a response with your key and the configured model.",
      url: COMPLETIONS_URL,
      requestBodyValues: undefined,
      statusCode: apiError?.statusCode,
      isRetryable: apiError?.isRetryable ?? false,
    });
  };

  const provider = createLlmProvider(
    { ...process.env, LLM_API_KEY: "personal", LLM_API_URL: OPENROUTER_BASE_URL },
    (input, init) => {
      if (input !== COMPLETIONS_URL) {
        throw new ApiError(502, "Unexpected OpenRouter request destination.");
      }
      return (async () => {
        // a key removed or replaced mid-generation must stop being billed at the next step
        const state = await currentOpenRouterKeyState(userId, ciphertext);
        if (!state) throw new ApiError(409, "Your OpenRouter key changed or was removed. Try again.");
        // the SDK and its error objects only see the placeholder
        const headers = new Headers(init?.headers);
        headers.set("Authorization", openRouterAuthorization(ciphertext, userId));
        const response = await fetch(input, { ...init, headers, redirect: "error", cache: "no-store" });
        // a key that works again (topped up, limit reset) shouldn't stay blocked until a manual test
        if (response.ok && state.flagged) {
          await clearOpenRouterKeyFailure(userId, ciphertext).catch(() => {
            logger.warn("Could not clear personal OpenRouter key failure");
          });
        }
        return response;
      })();
    },
  );
  if (!provider) throw new Error("Personal OpenRouter provider is unavailable");

  return {
    personal: true,
    model: wrapLanguageModel({
      model: provider(getLlmModel()),
      middleware: {
        specificationVersion: "v4",
        async wrapGenerate({ doGenerate }) {
          try {
            return await doGenerate();
          } catch (error) {
            throw await sanitizeError(error);
          }
        },
        async wrapStream({ doStream }) {
          try {
            const result = await doStream();
            return {
              ...result,
              stream: result.stream.pipeThrough(new TransformStream({
                async transform(part, controller) {
                  controller.enqueue(part.type === "error"
                    ? { type: "error", error: await sanitizeError(part.error) }
                    : part);
                },
              })),
            };
          } catch (error) {
            throw await sanitizeError(error);
          }
        },
      },
    }),
  };
}
