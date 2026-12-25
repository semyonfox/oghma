import { NextResponse } from 'next/server';
import {
  withErrorHandler,
  requireAuth,
  requireValidId,
  parseJson,
  tracedError,
  type RouteParamsContext,
} from '@/lib/api-error';
import sql from '@/database/pgsql';
import { effectiveStatus } from "@/lib/assignments/effective-status";
import { assignmentUpdateSchema, validateBody } from '@/lib/validations/schemas';

export const GET = withErrorHandler(async (
  _request,
  { params }: RouteParamsContext<{ id: string }>,
) => {
  const user = await requireAuth();

  const { id } = await params;
  requireValidId(id);

  const [row] = await sql`
    SELECT id, user_id,
           canvas_course_id::text AS canvas_course_id,
           canvas_assignment_id::text AS canvas_assignment_id,
           title, description, course_name, course_color,
           -- older databases kept these as NUMERIC, which postgres.js returns as strings
           due_at, previous_due_at, estimated_hours::float8 AS estimated_hours, logged_hours::float8 AS logged_hours, source, assignment_type,
           ${effectiveStatus()} AS status,
           submitted_at, score::float8 AS score, points_possible::float8 AS points_possible,
           graded_at, grade,
           (SELECT jsonb_build_object('comments', f.comments, 'rubric', f.rubric)
            FROM app.assignment_feedback f WHERE f.assignment_id = a.id AND f.user_id = ${user.user_id}::uuid) AS feedback,
           created_at, updated_at
    FROM app.assignments a
    WHERE id = ${id}::uuid AND user_id = ${user.user_id}::uuid
  `;

  if (!row) return tracedError('Not found', 404);
  return NextResponse.json(row);
});

export const PATCH = withErrorHandler(async (
  request,
  { params }: RouteParamsContext<{ id: string }>,
) => {
  const user = await requireAuth();

  const { id } = await params;
  requireValidId(id);

  const validation = validateBody(assignmentUpdateSchema, await parseJson(request));
  if (!validation.success) return validation.response;
  const { seen_due_at, ...changes } = validation.data;
  const updates: Record<string, unknown> = { ...changes, updated_at: new Date() };

  const result = await sql`
    WITH updated AS (
      UPDATE app.assignments
      SET ${sql(updates, ...Object.keys(updates))}
        ${seen_due_at
          ? sql`, previous_due_at = CASE WHEN due_at = ${seen_due_at}::timestamptz THEN NULL ELSE ${seen_due_at}::timestamptz END`
          : sql``}
      WHERE id = ${id}::uuid AND user_id = ${user.user_id}::uuid
      RETURNING *
    )
    SELECT id, user_id,
           canvas_course_id::text AS canvas_course_id,
           canvas_assignment_id::text AS canvas_assignment_id,
           title, description, course_name, course_color,
           due_at, previous_due_at, estimated_hours::float8 AS estimated_hours, logged_hours::float8 AS logged_hours, source, assignment_type,
           ${effectiveStatus()} AS status,
           submitted_at, score::float8 AS score, points_possible::float8 AS points_possible,
           graded_at, grade,
           created_at, updated_at
    FROM updated a
  `;
  if (result.length === 0) return tracedError('Not found', 404);

  return NextResponse.json(result[0]);
});

/**
 * DELETE /api/assignments/:id
 * Only manual assignments can be deleted. Canvas assignments are hidden instead.
 */
export const DELETE = withErrorHandler(async (
  _request,
  { params }: RouteParamsContext<{ id: string }>,
) => {
  const user = await requireAuth();

  const { id } = await params;
  requireValidId(id);

  const result = await sql`
    DELETE FROM app.assignments
    WHERE id = ${id}::uuid AND user_id = ${user.user_id}::uuid AND source = 'manual'
    RETURNING id
  `;

  if (result.length === 0) {
    // might be a canvas assignment -- check if it exists
    const [exists] = await sql`
      SELECT source FROM app.assignments
      WHERE id = ${id}::uuid AND user_id = ${user.user_id}::uuid
    `;
    if (exists?.source === 'canvas') {
      return tracedError('Canvas assignments cannot be deleted', 400);
    }
    return tracedError('Not found', 404);
  }

  return NextResponse.json({ deleted: true });
});
