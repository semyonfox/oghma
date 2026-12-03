import { z } from "zod";

export const openRouterKeyErrors = {
  401: "OpenRouter rejected your key. Replace or remove it in AI Settings.",
  402: "Your OpenRouter key has insufficient credits. Check your balance or key limit, or remove it in AI Settings.",
} as const;

type OpenRouterKeyErrorMessage = (typeof openRouterKeyErrors)[keyof typeof openRouterKeyErrors];

export function isOpenRouterKeyErrorMessage(value: unknown): value is OpenRouterKeyErrorMessage {
  return Object.values(openRouterKeyErrors).some((message) => message === value);
}

export const openRouterKeyStatusSchema = z.object({
  configured: z.boolean(),
  lastVerifiedAt: z.string().nullable(),
  status: z.enum(["not-configured", "verified", "invalid", "insufficient-credits"]),
});
