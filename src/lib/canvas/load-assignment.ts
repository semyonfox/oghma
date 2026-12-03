import sql from "@/database/pgsql";
import { ApiError, requireAuth, requireValidId, type RouteParamsContext } from "@/lib/api-error";
import { loadCanvasCredentials } from "./credentials";
import { CanvasClient } from "./client";
import { canvasHostFromInput } from "./institution-search";
import { CANVAS_ASSIGNMENT_INSTANCE_CONFLICT } from "./assignment-conflict";

export async function loadCanvasAssignment(context: RouteParamsContext<{ id: string }>) {
  const user = await requireAuth();
  const { id } = await context.params;
  requireValidId(id);
  const [row] = await sql<{
    canvas_course_id: string | null;
    canvas_assignment_id: string | null;
    canvas_domain: string | null;
  }[]>`
    SELECT canvas_course_id::text, canvas_assignment_id::text, canvas_domain
    FROM app.assignments
    WHERE id = ${id}::uuid AND user_id = ${user.user_id}::uuid AND source = 'canvas'
  `;
  if (!row) throw new ApiError(404, "Canvas assignment not found");
  const credentials = await loadCanvasCredentials(user.user_id);
  const domain = credentials && canvasHostFromInput(credentials.domain);
  if (!credentials || !domain || row.canvas_domain !== domain) {
    throw new ApiError(409, CANVAS_ASSIGNMENT_INSTANCE_CONFLICT);
  }
  if (!row.canvas_course_id || !row.canvas_assignment_id) throw new ApiError(404, "Canvas assignment not found");

  const client = new CanvasClient(domain, credentials.token);
  const path = `/courses/${encodeURIComponent(row.canvas_course_id)}/assignments/${encodeURIComponent(row.canvas_assignment_id)}`;
  const result = await client.getAssignment(row.canvas_course_id, row.canvas_assignment_id);
  if (result.unauthorized) throw new ApiError(409, "Your Canvas token is invalid or expired. Reconnect Canvas in Settings");
  if (!result.data || result.error) throw new ApiError(result.forbidden ? 403 : 502, "Could not load this assignment from Canvas");
  return {
    id, userId: user.user_id, domain, courseId: row.canvas_course_id,
    assignmentId: row.canvas_assignment_id, assignment: result.data, client, path,
    url: `https://${domain}${path}`,
  };
}
