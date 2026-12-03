import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, parseJson, requireAuth, withErrorHandler } from "@/lib/api-error";
import {
  readOpenRouterKeyStatus,
  removeOpenRouterKey,
  saveOpenRouterKey,
  testOpenRouterKey,
} from "@/lib/openrouter-key";
import { checkRateLimit } from "@/lib/rate-limiter";

const keyInput = z.object({
  key: z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9_-]+$/),
});

const noStore = { headers: { "Cache-Control": "no-store" } };

export const GET = withErrorHandler(async () => {
  const user = await requireAuth();
  return NextResponse.json(await readOpenRouterKeyStatus(user.user_id), noStore);
});

export const PUT = withErrorHandler(async (request) => {
  const user = await requireAuth();
  const limited = await checkRateLimit("openrouter-key", user.user_id);
  if (limited) return limited;

  const parsed = keyInput.safeParse(await parseJson(request, 1024));
  if (!parsed.success) throw new ApiError(400, "Enter a valid OpenRouter API key.");
  return NextResponse.json(await saveOpenRouterKey(user.user_id, parsed.data.key), noStore);
});

export const POST = withErrorHandler(async () => {
  const user = await requireAuth();
  const limited = await checkRateLimit("openrouter-key", user.user_id);
  if (limited) return limited;

  return NextResponse.json(await testOpenRouterKey(user.user_id), noStore);
});

export const DELETE = withErrorHandler(async () => {
  const user = await requireAuth();
  return NextResponse.json(await removeOpenRouterKey(user.user_id), noStore);
});
