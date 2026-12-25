import { NextResponse } from "next/server";
import { withErrorHandler } from "@/lib/api-error";
import { loadCourseworkAssignment } from "@/lib/canvas/load-assignment";
import { readSubmissionView } from "@/lib/canvas/submission-details";
import { submitAssignment } from "@/lib/canvas/submit-assignment";

export const GET = withErrorHandler(async (request) => {
  const details = await readSubmissionView(await loadCourseworkAssignment(request));
  return NextResponse.json(details, { headers: { "Cache-Control": "private, no-store" } });
});

export const POST = withErrorHandler(async (request) =>
  submitAssignment(request, () => loadCourseworkAssignment(request)),
);
