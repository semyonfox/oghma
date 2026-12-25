import sql from "@/database/pgsql";
import { ApiError, requireAuth, requireValidId, type RouteParamsContext } from "@/lib/api-error";
import { loadCanvasCredentials } from "./credentials";
import { CANVAS_NOT_FOUND } from "./assignment-materials";
import { CanvasClient } from "./client";
import { canvasHostFromInput } from "./institution-search";
import { CANVAS_ASSIGNMENT_INSTANCE_CONFLICT } from "./assignment-conflict";
import { canvasIdSchema } from "@/lib/canvas-mcp/src/tools/canvas-id";

export async function loadCanvasAssignment(
  context: RouteParamsContext<{ id: string }>,
  checkSubmission = false,
) {
  const user = await requireAuth();
  const { id } = await context.params;
  requireValidId(id);
  const [row] = await sql<
    {
      canvas_course_id: string | null;
      canvas_assignment_id: string | null;
      canvas_domain: string | null;
    }[]
  >`
    SELECT canvas_course_id::text, canvas_assignment_id::text, canvas_domain
    FROM app.assignments
    WHERE id = ${id}::uuid AND user_id = ${user.user_id}::uuid AND source = 'canvas'
  `;
  if (!row) throw new ApiError(404, "Canvas assignment not found");
  if (!row.canvas_course_id || !row.canvas_assignment_id)
    throw new ApiError(404, "Canvas assignment not found");
  return readAssignment(
    user.user_id,
    id,
    row.canvas_domain,
    row.canvas_course_id,
    row.canvas_assignment_id,
    checkSubmission,
  );
}

// locked, undated and older work can appear in the gradebook without a tracker row
export async function loadCourseworkAssignment(request: Request) {
  const { user_id: userId } = await requireAuth();
  const params = new URL(request.url).searchParams;
  const domain = params.get("domain");
  const course = canvasIdSchema.safeParse(params.get("courseId"));
  const assignment = canvasIdSchema.safeParse(params.get("assignmentId"));
  if (!course.success || !assignment.success || !domain) throw new ApiError(400, "Invalid Canvas assignment");
  const [row] = await sql<{ id: string }[]>`
    SELECT id FROM app.assignments
    WHERE user_id = ${userId}::uuid AND source = 'canvas' AND canvas_domain = ${domain}
      AND canvas_course_id = ${course.data}::bigint AND canvas_assignment_id = ${assignment.data}::bigint
  `;
  return readAssignment(userId, row?.id ?? null, domain, course.data, assignment.data, true);
}

async function readAssignment(
  userId: string,
  id: string | null,
  expectedDomain: string | null,
  courseId: string,
  assignmentId: string,
  checkSubmission: boolean,
) {
  const credentials = await loadCanvasCredentials(userId);
  const domain = credentials && canvasHostFromInput(credentials.domain);
  if (!credentials || !domain || expectedDomain !== domain) {
    throw new ApiError(409, CANVAS_ASSIGNMENT_INSTANCE_CONFLICT);
  }

  const client = new CanvasClient(domain, credentials.token);
  const path = `/courses/${encodeURIComponent(courseId)}/assignments/${encodeURIComponent(assignmentId)}`;
  const result = await client.getAssignment(courseId, assignmentId, checkSubmission);
  if (result.unauthorized)
    throw new ApiError(409, "Your Canvas token is invalid or expired. Reconnect Canvas in Settings");
  if (result.error === CANVAS_NOT_FOUND)
    throw new ApiError(404, "This assignment is no longer in Canvas. Your lecturer may have removed or hidden it. Ask them if you still need it.");
  if (result.forbidden)
    throw new ApiError(403, "Canvas will not show you this assignment. Ask your lecturer if you still need it.");
  if (!result.data || result.error || String(result.data.id) !== assignmentId) {
    throw new ApiError(502, "Could not load this assignment from Canvas");
  }
  return {
    id,
    userId,
    domain,
    courseId,
    assignmentId,
    assignment: result.data,
    client,
    path,
    url: `https://${domain}${path}`,
  };
}

export type LoadedAssignment = Awaited<ReturnType<typeof loadCanvasAssignment>>;
