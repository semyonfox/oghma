import { NextResponse } from "next/server";
import { parseJson, requireAuth, withErrorHandler } from "@/lib/api-error";
import { getStudyPlan, replan } from "@/lib/planner/store";
import { studyPlanSchema, validateBody } from "@/lib/validations/schemas";

export const GET = withErrorHandler(async () => {
  const user = await requireAuth();
  return NextResponse.json(await getStudyPlan(user.user_id));
});

export const PUT = withErrorHandler(async request => {
  const user = await requireAuth();
  const result = validateBody(studyPlanSchema, await parseJson(request));
  if (!result.success) return result.response;
  return NextResponse.json(await replan(user.user_id, result.data));
});

export const POST = withErrorHandler(async () => {
  const user = await requireAuth();
  return NextResponse.json(await replan(user.user_id));
});
