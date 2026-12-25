import { NextResponse } from "next/server";
import { ApiError, withErrorHandler, type RouteParamsContext } from "@/lib/api-error";
import { loadCanvasAssignment } from "@/lib/canvas/load-assignment";
import { loadMaterials } from "@/lib/canvas/load-assignment-materials";
import { normalizeCanvasCourseSelection } from "@/lib/canvas/id";
import { startCanvasRun } from "@/lib/canvas/import-runs";
import { CanvasTrashConflictError } from "@/lib/canvas/trash-conflicts";
import { enqueueCanvasDiscoverJob } from "@/lib/queue";
import logger from "@/lib/logger";
import { assertCanvasContentEnabled } from "@/lib/canvas/content-policy";

export const GET = withErrorHandler(async (_request, context: RouteParamsContext<{ id: string }>) => {
  const { materials } = await loadMaterials(await loadCanvasAssignment(context));
  return NextResponse.json({ materials });
});

export const POST = withErrorHandler(async (_request, context: RouteParamsContext<{ id: string }>) => {
  assertCanvasContentEnabled();
  const { client, userId, courseId, assignmentId, materials } = await loadMaterials(await loadCanvasAssignment(context));
  if (!materials.some(material => material.status === "available")) {
    return NextResponse.json({ queued: false });
  }
  const course = await client.getCourse(courseId);
  if (!course.data || course.error) throw new ApiError(502, "Could not load the Canvas course");
  const result = await startCanvasRun({
    userId,
    courses: [normalizeCanvasCourseSelection({ ...course.data, id: courseId, assignmentId })],
    mode: "import",
    checkTrash: true,
  }).catch((error: unknown) => {
    if (error instanceof CanvasTrashConflictError) {
      throw new ApiError(409, "Restore this course's folders from Trash before importing materials.");
    }
    throw error;
  });
  if (result.kind === "conflict") throw new ApiError(409, "Another Canvas import is running. Wait for it to finish, then try again.");
  if (result.kind === "created") {
    try {
      // the same dedupe id the worker's republish uses, so a recovery pass
      // can't publish a second discovery for this job
      await enqueueCanvasDiscoverJob(result.jobId, userId);
    } catch (error) {
      // The worker's database poll also dispatches queued imports.
      logger.warn("Assignment import queued in database; queue dispatch unavailable", { jobId: result.jobId, error });
    }
  }
  return NextResponse.json({ queued: true, jobId: result.jobId });
});
