import { NextResponse } from "next/server";
import {
  withErrorHandler,
  requireAuth,
  ApiError,
  parseJsonObject,
} from "@/lib/api-error";
import { CanvasTrashConflictError } from "@/lib/canvas/trash-conflicts";
import { CanvasClient } from "@/lib/canvas/client";
import sql from "@/database/pgsql";
import { enqueueCanvasDiscoverJob } from "@/lib/queue";
import logger from "@/lib/logger";
import { loadCanvasCredentials, markCanvasTokenInvalid } from "@/lib/canvas/credentials";
import { activeCanvasRun, canonicalCanvasCourses, lockCanvasRuns, startCanvasRun } from "@/lib/canvas/import-runs";
import { isValidUUID } from "@/lib/utils/uuid";
import { cancelActiveCanvasImportJobs } from "@/lib/canvas/cancel-import-jobs";
import { assertCanvasContentEnabled, canvasImportApprovalFileLimit } from "@/lib/canvas/content-policy";
import { discoverCanvasCourses, isCanvasCourseImportable } from "@/lib/canvas/sync-courses";
import { estimateCanvasImports } from "@/lib/canvas/import-discovery";
import { normalizeCanvasCourseSelection } from "@/lib/canvas/id";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * POST /api/canvas/import
 *
 * Queues a background import job for the selected courses.
 * The import-worker process picks this up and runs the full pipeline.
 *
 * Set estimateOnly to preview the selection. Starting a large import requires
 * approveLargeImport: true.
 */
export const POST = withErrorHandler(async (request) => {
  const user = await requireAuth();
  assertCanvasContentEnabled();

  const { courseIds, expectedActiveJobId, keepTrashedFolders, estimateOnly, approveLargeImport } =
    await parseJsonObject(request);
  if ([estimateOnly, approveLargeImport].some((value) => value !== undefined && typeof value !== "boolean")) {
    throw new ApiError(400, "Invalid import estimate or approval flag");
  }
  if (expectedActiveJobId !== undefined && !isValidUUID(expectedActiveJobId)) {
    throw new ApiError(400, "Invalid expected active import ID");
  }

  if (!Array.isArray(courseIds) || courseIds.length === 0) {
    throw new ApiError(400, "courseIds array is required");
  }
  let normalizedCourseIds;
  try {
    normalizedCourseIds = canonicalCanvasCourses(courseIds);
  } catch (error) {
    throw new ApiError(
      400,
      error instanceof Error ? error.message : "Invalid Canvas course ID",
    );
  }

  if (keepTrashedFolders !== undefined && typeof keepTrashedFolders !== "boolean") {
    throw new ApiError(400, "Invalid Trash choice");
  }
  const credentials = await loadCanvasCredentials(user.user_id);
  if (!credentials) {
    throw new ApiError(400, "No Canvas account connected");
  }

  // resolve the selection against Canvas itself. the picker shows courses Canvas won't
  // serve under a placeholder name, so names come from Canvas and those courses are dropped
  const client = new CanvasClient(credentials.domain, credentials.token);
  const discovery = await discoverCanvasCourses(
    client,
    normalizedCourseIds.map((course) => course.id),
  );
  if (discovery.unauthorized) {
    await markCanvasTokenInvalid(user.user_id);
    throw new ApiError(401, "Canvas token is invalid or expired");
  }
  if (discovery.error) {
    throw new ApiError(502, `Canvas connection failed: ${discovery.error}`);
  }
  const canvasCourses = new Map(discovery.data.map((course) => [String(course.id), course]));
  const courses = normalizedCourseIds.flatMap((selected) => {
    const course = canvasCourses.get(selected.id);
    if (!course || !isCanvasCourseImportable(course)) return [];
    return [{
      ...normalizeCanvasCourseSelection(course),
      ...(selected.assignmentId ? { assignmentId: selected.assignmentId } : {}),
    }];
  });
  if (courses.length === 0) {
    throw new ApiError(400, "Canvas does not give access to the selected courses");
  }

  if (estimateOnly || approveLargeImport !== true) {
    const estimate = await estimateCanvasImports(client, user.user_id, courses, estimateOnly === true)
      .catch(async (error: unknown) => {
        if (error instanceof ApiError && error.statusCode === 401) {
          await markCanvasTokenInvalid(user.user_id);
        }
        throw error;
      });
    const files = estimate.courses.reduce((total, course) => total + course.files, 0);
    const fileLimit = canvasImportApprovalFileLimit();
    const requiresApproval = estimate.incomplete || files > fileLimit;
    const preview = { ...estimate, files, fileLimit, requiresApproval };
    if (estimateOnly) return NextResponse.json(preview);
    if (requiresApproval) {
      return NextResponse.json({ code: "canvas_import_approval_required", estimate: preview }, { status: 409 });
    }
  }

  const result = await startCanvasRun({
    checkTrash: !keepTrashedFolders,
    userId: user.user_id,
    courses,
    mode: "import",
    expectedActiveJobId: typeof expectedActiveJobId === "string" ? expectedActiveJobId : undefined,
  }).catch((error: unknown) => {
    if (error instanceof CanvasTrashConflictError) return error;
    throw error;
  });
  if (result instanceof CanvasTrashConflictError) {
    return NextResponse.json({ code: "canvas_folders_in_trash", folders: result.folders }, { status: 409 });
  }
  if (result.kind === "conflict") {
    return NextResponse.json({ error: "The active import changed. Confirm the current import before replacing it.", activeJob: result.activeJob }, { status: 409 });
  }
  const jobId = result.jobId;
  if (result.kind === "existing") {
    return NextResponse.json({ success: true, queued: true, alreadyActive: true, jobId });
  }

  try {
    await enqueueCanvasDiscoverJob(jobId, user.user_id);
  } catch (queueErr) {
    // non-fatal: worker DB safety-net poll catches it
    logger.warn("queue enqueue failed (job still queued in DB)", {
      jobId,
      error: errorMessage(queueErr),
    });
  }

  return NextResponse.json({ success: true, queued: true, jobId });
});

/**
 * DELETE /api/canvas/import
 *
 * Cancels the active import job for the current user.
 * Marks the job and all its in-flight file records as cancelled.
 */
export const DELETE = withErrorHandler(async (request) => {
  const user = await requireAuth();

  const expectedJobId = request.nextUrl.searchParams.get("jobId");
  if (!isValidUUID(expectedJobId)) throw new ApiError(400, "An import ID is required to stop it");
  const outcome = await sql.begin(async (tx) => {
    await lockCanvasRuns(tx, user.user_id);
    const active = await activeCanvasRun(tx, user.user_id);
    if (active && active.id !== expectedJobId) return { conflict: true, cancelled: [] };
    return { conflict: false, cancelled: active
      ? await cancelActiveCanvasImportJobs(tx, user.user_id, "Stopped by user") : [] };
  });
  if (outcome.conflict) return NextResponse.json({ error: "The active import changed. Refresh before stopping it." }, { status: 409 });
  const cancelled = outcome.cancelled;

  if (cancelled.length === 0) {
    return NextResponse.json({
      success: true,
      cancelled: false,
      reason: "No active job",
    });
  }

  const jobId = cancelled[0].id;

  return NextResponse.json({ success: true, cancelled: true, jobId });
});
