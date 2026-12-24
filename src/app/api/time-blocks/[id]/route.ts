import { NextResponse } from 'next/server';
import {
  withErrorHandler,
  requireAuth,
  requireValidId,
  tracedError,
  parseJson,
  type RouteParamsContext,
} from '@/lib/api-error';
import sql from '@/database/pgsql';
import { timeBlockUpdateSchema, validateBody } from '@/lib/validations/schemas';
import { assertValidTimeBlockSpan, pomodoroCountForRange } from '@/lib/calendar/time-blocks';

interface StoredBlock {
  title: string | null;
  starts_at: string | Date;
  ends_at: string | Date;
}

export const PATCH = withErrorHandler(async (
  request,
  { params }: RouteParamsContext<{ id: string }>,
) => {
  const user = await requireAuth();

  const { id } = await params;
  requireValidId(id);

  const validation = validateBody(timeBlockUpdateSchema, await parseJson(request));
  if (!validation.success) return validation.response;
  const { starts_at, ends_at, assignment_id, title, completed } = validation.data;

  return sql.begin(async (tx) => {
    let pomodoroCount: number | undefined;
    const updates: Record<string, unknown> = {};
    if (starts_at || ends_at || title !== undefined) {
      const [existing] = await tx<StoredBlock[]>`
        SELECT title, starts_at, ends_at FROM app.time_blocks
        WHERE id = ${id}::uuid AND user_id = ${user.user_id}::uuid
        FOR UPDATE
      `;
      if (!existing) return tracedError('Not found', 404);
      const start = new Date(starts_at ?? existing.starts_at);
      const end = new Date(ends_at ?? existing.ends_at);
      if (starts_at || ends_at) {
        assertValidTimeBlockSpan(start, end);
        pomodoroCount = pomodoroCountForRange(start, end);
      }
      if (
        start.getTime() !== new Date(existing.starts_at).getTime() ||
        end.getTime() !== new Date(existing.ends_at).getTime() ||
        (title !== undefined && title !== existing.title)
      ) updates.planned = false;
    }

    if (assignment_id) {
      const [owned] = await tx`
        SELECT 1 FROM app.assignments
        WHERE id = ${assignment_id}::uuid AND user_id = ${user.user_id}::uuid
      `;
      if (!owned) {
        return tracedError('assignment_id does not belong to you', 403);
      }
    }

    if (starts_at !== undefined) updates.starts_at = starts_at;
    if (ends_at !== undefined) updates.ends_at = ends_at;
    if (assignment_id !== undefined) updates.assignment_id = assignment_id;
    if (title !== undefined) updates.title = title;
    if (pomodoroCount !== undefined) updates.pomodoro_count = pomodoroCount;
    if (completed !== undefined) updates.completed = completed;
    updates.updated_at = new Date();

    const result = await tx`
      UPDATE app.time_blocks SET ${tx(updates, ...Object.keys(updates))}
      WHERE id = ${id}::uuid AND user_id = ${user.user_id}::uuid
      RETURNING id, user_id, assignment_id, title, starts_at, ends_at,
                pomodoro_count, completed, planned, created_at, updated_at
    `;

    if (result.length === 0) return tracedError('Not found', 404);
    return NextResponse.json(result[0]);
  });
});

export const DELETE = withErrorHandler(async (
  _request,
  { params }: RouteParamsContext<{ id: string }>,
) => {
  const user = await requireAuth();

  const { id } = await params;
  requireValidId(id);

  const result = await sql`
    DELETE FROM app.time_blocks
    WHERE id = ${id}::uuid AND user_id = ${user.user_id}::uuid
    RETURNING id
  `;

  if (result.length === 0) return tracedError('Not found', 404);
  return NextResponse.json({ deleted: true });
});
