import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJsonObject, requireAuth, withErrorHandler } from "@/lib/api-error";
import { loadAchievementDashboard } from "@/lib/achievements/engine";
import { resolveTimeZone } from "@/lib/quiz/time-zone";
import { validateBody } from "@/lib/validations/schemas";

const requestSchema = z.object({ timeZone: z.string().max(64) });

export const POST = withErrorHandler(async (request) => {
  const user = await requireAuth();
  const body = validateBody(requestSchema, await parseJsonObject(request));
  if (!body.success) return body.response;

  return NextResponse.json(
    await loadAchievementDashboard(user.user_id, resolveTimeZone(body.data.timeZone)),
    { headers: { "Cache-Control": "no-store" } },
  );
});
