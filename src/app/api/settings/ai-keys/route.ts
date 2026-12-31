import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, parseJson, requireAuth, withErrorHandler } from "@/lib/api-error";
import { keyBelongsElsewhere, personalAiMessage, personalAiServiceIds, PLATFORM_AI } from "@/lib/personal-ai";
import { chooseAi, loadSavedKey, readPersonalAiState, removeKey, type SavedKey } from "@/lib/personal-ai-keys";
import { checkRateLimit } from "@/lib/rate-limiter";
import { savePersonalKey, testSavedKey } from "@/lib/user-llm";

const service = z.enum(personalAiServiceIds);
const serviceInput = z.object({ service });
const keyInput = z.object({
  service,
  key: z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9_-]+$/),
});
const choiceInput = z.object({ active: z.enum([PLATFORM_AI, ...personalAiServiceIds]) });

async function readInput<T>(request: Request, schema: z.ZodType<T>, message: string): Promise<T> {
  const parsed = schema.safeParse(await parseJson(request, 1024));
  if (!parsed.success) throw new ApiError(400, message);
  return parsed.data;
}

async function stateResponse(userId: string, tested?: SavedKey) {
  return NextResponse.json(await readPersonalAiState(userId, undefined, tested), { headers: { "Cache-Control": "no-store" } });
}

export const GET = withErrorHandler(async () => {
  const user = await requireAuth();
  return stateResponse(user.user_id);
});

/** tests a key, then saves it and starts using it */
export const PUT = withErrorHandler(async (request) => {
  const user = await requireAuth();
  const limited = await checkRateLimit("ai-key", user.user_id);
  if (limited) return limited;

  const input = await readInput(request, keyInput, "Enter a valid API key.");
  if (keyBelongsElsewhere(input.service, input.key)) {
    throw new ApiError(400, personalAiMessage(input.service, "misplaced"));
  }
  await savePersonalKey(user.user_id, input.service, input.key);
  return stateResponse(user.user_id);
});

export const POST = withErrorHandler(async (request) => {
  const user = await requireAuth();
  const limited = await checkRateLimit("ai-key", user.user_id);
  if (limited) return limited;

  const input = await readInput(request, serviceInput, "Choose a service.");
  const saved = await loadSavedKey(user.user_id, input.service);
  await testSavedKey(saved);
  return stateResponse(user.user_id, saved);
});

export const PATCH = withErrorHandler(async (request) => {
  const user = await requireAuth();
  const { active } = await readInput(request, choiceInput, "Choose a service.");
  await chooseAi(user.user_id, active);
  return stateResponse(user.user_id);
});

export const DELETE = withErrorHandler(async (request) => {
  const user = await requireAuth();
  const input = await readInput(request, serviceInput, "Choose a service.");
  await removeKey(user.user_id, input.service);
  return stateResponse(user.user_id);
});
