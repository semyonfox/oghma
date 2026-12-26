import { checkRateLimit } from "@/lib/rate-limiter";
import { NextResponse } from "next/server";
import { requireAuth, requireValidId, withErrorHandler } from "@/lib/api-error";
import { enqueueStudyJobs } from "@/lib/study-map/jobs";
import logger from "@/lib/logger";
import { jobCreateSchema } from "@/lib/study-map/types";
import { readStudyBody, type StudyMapRouteContext } from "@/lib/study-map/api";

export const POST = withErrorHandler(
  async (request, { params }: StudyMapRouteContext) => {
    const user = await requireAuth();
    const limited = await checkRateLimit("study-map-jobs", user.user_id);
    if (limited) return limited;
    const studyMapId = requireValidId((await params).id);
    const queued = await enqueueStudyJobs(
      user.user_id,
      studyMapId,
      await readStudyBody(request, jobCreateSchema),
    );
    logger.info("study jobs queued", { studyMapId, count: queued });
    return NextResponse.json({ queued }, { status: 202 });
  },
);
