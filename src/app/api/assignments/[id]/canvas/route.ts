import { NextResponse } from "next/server";
import { withErrorHandler, type RouteParamsContext } from "@/lib/api-error";
import { loadCanvasAssignment } from "@/lib/canvas/load-assignment";
import { readSubmissionDetails } from "@/lib/canvas/submission-details";
import { submitAssignment } from "@/lib/canvas/submit-assignment";

export const GET = withErrorHandler(async (_request, context: RouteParamsContext<{ id: string }>) => {
  const { details } = await readSubmissionDetails(await loadCanvasAssignment(context, true));
  return NextResponse.json(details, { headers: { "Cache-Control": "private, no-store" } });
});

export const POST = withErrorHandler(async (request, context: RouteParamsContext<{ id: string }>) =>
  submitAssignment(request, () => loadCanvasAssignment(context, true)),
);
