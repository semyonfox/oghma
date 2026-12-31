import { z } from "zod";

// the services a personal key can belong to. addresses are fixed here because the
// server sends notes and the key to them. safe to import in the browser

export const personalAiServiceIds = ["openrouter", "anthropic", "openai"] as const;
export type PersonalAiServiceId = (typeof personalAiServiceIds)[number];

export const PLATFORM_AI = "oghmanotes";
export type ActiveAi = typeof PLATFORM_AI | PersonalAiServiceId;

/** why a saved key can't be used, as stored in the *_key_error columns */
export type KeyFailureStatus = 401 | 402 | 403;
/** why a request with the user's own key got no answer. only the numbers say something about the key itself */
export type PersonalAiFailure = KeyFailureStatus | "declined" | "limited" | "failed";

interface ProviderError {
  code: string;
  type: string;
  message: string;
  detail: string;
  flagged: boolean;
}

interface PersonalAiService {
  name: string;
  baseUrl: string;
  endpoint: string;
  /** null runs the model the server is configured with */
  model: { id: string; name: string } | null;
  keysUrl: string;
  retention: string;
  retentionUrl: string;
  note?: string;
  /** thinking counts towards the output limit, so small limits would end before an answer */
  minOutputTokens: number;
  authHeader: (key: string) => [name: string, value: string];
  keyFailure: (status: number | undefined, error: ProviderError) => PersonalAiFailure | null;
}

const OPENAI_CREDIT_CODES = new Set([
  "credit_balance_exhausted",
  "insufficient_quota",
  "organization_spend_limit_exceeded",
  "project_spend_limit_exceeded",
  "api_key_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
]);

export const personalAiServices: Record<PersonalAiServiceId, PersonalAiService> = {
  openrouter: {
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    model: null,
    keysUrl: "https://openrouter.ai/settings/keys",
    retention: "Every request asks for zero data retention, so only companies that agree not to keep your text can answer.",
    retentionUrl: "https://openrouter.ai/docs/guides/features/zdr",
    minOutputTokens: 0,
    authHeader: (key) => ["Authorization", `Bearer ${key}`],
    keyFailure: (status, { code, message, detail, flagged }) => {
      if (status === 401 || code === "401") return 401;
      // money held for requests still running, which frees up when they finish
      if (detail === "openrouter_in_flight_budget") return "limited";
      if (status === 402 || code === "402" || /^Key limit exceeded/i.test(message)) return 402;
      if (flagged) return "declined";
      return status === 403 || status === 404 || code === "403" || code === "404" ? 403 : null;
    },
  },
  anthropic: {
    name: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    endpoint: "https://api.anthropic.com/v1/messages",
    model: { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6" },
    keysUrl: "https://platform.claude.com/keys/api-keys",
    retention: "Anthropic normally deletes what you send and its replies within 30 days. It can keep flagged content for up to 2 years.",
    retentionUrl: "https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data",
    note: "When you create the key, scope it to one workspace. This model always thinks a little, so turning Thinking off in chat only makes it think less.",
    minOutputTokens: 25_000,
    authHeader: (key) => ["x-api-key", key],
    keyFailure: (status, { type, message, detail }) => {
      if (status === 401 || type === "authentication_error") return 401;
      // an empty balance and a reached spend limit both arrive as a plain 400
      if (
        status === 402 || type === "billing_error" || detail === "enforced_spend_limit_reached" ||
        /credit balance is too low|^You have reached your specified (workspace )?API usage limits/i.test(message)
      ) return 402;
      return status === 403 || status === 404 || type === "permission_error" || type === "not_found_error" ? 403 : null;
    },
  },
  openai: {
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    endpoint: "https://api.openai.com/v1/responses",
    model: { id: "gpt-6-luna", name: "GPT-6 Luna" },
    keysUrl: "https://platform.openai.com/api-keys",
    retention: "OpenAI normally keeps what you send and its replies for up to 30 days to check for misuse. It can keep them longer if the law requires it or to prevent harm.",
    retentionUrl: "https://developers.openai.com/api/docs/guides/your-data",
    note: "Chat can't show this model's thinking.",
    minOutputTokens: 25_000,
    authHeader: (key) => ["Authorization", `Bearer ${key}`],
    keyFailure: (status, { code }) => {
      if (status === 401 || code === "invalid_api_key") return 401;
      if (OPENAI_CREDIT_CODES.has(code)) return 402;
      return status === 403 || status === 404 || code === "model_not_found" ? 403 : null;
    },
  },
};

const text = z.union([z.string(), z.number()]).nullish().transform((value) => String(value ?? "")).catch("");
const providerErrorSchema = z.object({
  code: text,
  type: text,
  message: text,
  details: z.object({ error_code: text }).nullish().catch(null),
  metadata: z.object({ limit_source: text, flagged_input: z.unknown().optional() }).nullish().catch(null),
});
const LIMIT_CODES = new Set(["429", "rate_limit_exceeded", "slow_down"]);

/** reads the reason out of a provider's error body, whether or not it is wrapped in `error` */
export function personalAiFailure(service: PersonalAiServiceId, status: number | undefined, body: unknown): PersonalAiFailure {
  const inner = z.object({ error: z.record(z.string(), z.unknown()) }).safeParse(body);
  const parsed = providerErrorSchema.safeParse(inner.success ? inner.data.error : body);
  const { details, metadata, ...error } = parsed.success
    ? parsed.data
    : { code: "", type: "", message: "", details: null, metadata: null };
  const failure = personalAiServices[service].keyFailure(status, {
    ...error,
    detail: details?.error_code || metadata?.limit_source || "",
    flagged: metadata?.flagged_input !== undefined,
  });
  if (failure) return failure;
  return status === 429 || error.type === "rate_limit_error" || LIMIT_CODES.has(error.code) ? "limited" : "failed";
}

const PASTED_PREFIXES: [string, PersonalAiServiceId][] = [["sk-or-", "openrouter"], ["sk-ant-", "anthropic"]];

/** a key pasted under the wrong service would be sent to the wrong company */
export function keyBelongsElsewhere(service: PersonalAiServiceId, key: string): boolean {
  const owner = PASTED_PREFIXES.find(([prefix]) => key.startsWith(prefix))?.[1];
  return owner !== undefined && owner !== service;
}

export const personalAiMessages = {
  401: "{service} rejected your key. Replace it in AI Settings or switch back to OghmaNotes AI.",
  402: "Your {service} key is out of credit or has reached its spending limit. Top it up, or switch back to OghmaNotes AI.",
  403: "Your {service} key can't use this model. Check what the key is allowed to use, or switch back to OghmaNotes AI.",
  declined: "{service} declined to answer this one. Ask it another way, or switch back to OghmaNotes AI.",
  limited: "{service} is limiting how much your key can do right now. Wait a minute and try again, or switch back to OghmaNotes AI.",
  failed: "{service} couldn't answer this with your key. Try again in a minute, or switch back to OghmaNotes AI.",
  busy: "{service} didn't answer the test. Try again in a minute.",
  refused: "{service} refused the test request. Check the key's settings with {service}, then try again.",
  misplaced: "That looks like a key for a different service, so it wasn't sent to {service}.",
} as const;
export type PersonalAiMessage = keyof typeof personalAiMessages;

export function personalAiMessage(service: PersonalAiServiceId, message: PersonalAiMessage): string {
  return personalAiMessages[message].replaceAll("{service}", personalAiServices[service].name);
}

/** errors cross the API and saved jobs as plain text, so the browser finds the translation from it */
export function parsePersonalAiMessage(value: unknown): { template: string; service: string } | null {
  for (const id of personalAiServiceIds) {
    for (const template of Object.values(personalAiMessages)) {
      const service = personalAiServices[id].name;
      if (template.replaceAll("{service}", service) === value) return { template, service };
    }
  }
  return null;
}

const keyStateSchema = z.object({
  lastVerifiedAt: z.string().nullable(),
  failure: z.union([z.literal(401), z.literal(402), z.literal(403)]).nullable(),
}).nullable();

export const personalAiStateSchema = z.object({
  active: z.enum([PLATFORM_AI, ...personalAiServiceIds]),
  keys: z.object({ openrouter: keyStateSchema, anthropic: keyStateSchema, openai: keyStateSchema }),
});
export type PersonalAiState = z.infer<typeof personalAiStateSchema>;
