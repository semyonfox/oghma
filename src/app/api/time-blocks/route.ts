import { NextResponse } from 'next/server';
import { withErrorHandler, requireAuth, ApiError, parseJson } from '@/lib/api-error';
import sql from '@/database/pgsql';
import { evaluateAchievements } from '@/lib/achievements/engine';
import { visibleBlocks } from '@/lib/planner/visible-blocks';
import {
  assertValidTimeBlockQueryRange,
  assertValidTimeBlockSpan,
  MAX_TIME_BLOCKS_PER_RANGE,
  pomodoroCountForRange,
} from '@/lib/calendar/time-blocks';
import {
  timeBlockCreateSchema,
  timeBlockRangeSchema,
  validateBody,
} from '@/lib/validations/schemas';

/**
 * GET /api/time-blocks?start=ISO&end=ISO
 * List time blocks overlapping a date range of at most 100 days.
 */
export const GET = withErrorHandler(async (request) => {
  const user = await requireAuth();

  const url = new URL(request.url);
  const rangeValidation = validateBody(timeBlockRangeSchema, {
    start: url.searchParams.get('start'),
    end: url.searchParams.get('end'),
  });
  if (!rangeValidation.success) return rangeValidation.response;
  const { start, end } = rangeValidation.data;
  assertValidTimeBlockQueryRange(new Date(start), new Date(end));

  const rows = await sql`
    SELECT tb.id, tb.user_id, tb.assignment_id, tb.title, tb.starts_at, tb.ends_at,
           tb.pomodoro_count, tb.completed, tb.planned, tb.created_at, tb.updated_at,
           COALESCE(a.title, e.name) AS assignment_title, a.course_name, a.course_color,
           a.assignment_type
    FROM app.time_blocks tb
    LEFT JOIN app.assignments a ON a.id = tb.assignment_id AND a.user_id = ${user.user_id}::uuid
    LEFT JOIN app.study_exams e ON e.id = tb.exam_id AND e.user_id = tb.user_id
    WHERE tb.user_id = ${user.user_id}::uuid
      AND tb.starts_at < ${end}::timestamptz
      AND tb.ends_at > ${start}::timestamptz
      AND ${visibleBlocks()}
    ORDER BY tb.starts_at ASC
    LIMIT ${MAX_TIME_BLOCKS_PER_RANGE}
  `;

  return NextResponse.json(rows);
});

/**
 * POST /api/time-blocks
 * Create a time block. Auto-calculates pomodoro_count from duration.
 * Overlapping blocks are allowed; the calendar UI warns before creating one.
 */
export const POST = withErrorHandler(async (request) => {
  const user = await requireAuth();

  const validation = validateBody(timeBlockCreateSchema, await parseJson(request));
  if (!validation.success) return validation.response;
  const { assignment_id, title, starts_at, ends_at } = validation.data;

  const start = new Date(starts_at);
  const end = new Date(ends_at);
  assertValidTimeBlockSpan(start, end);

  // Verify an optional assignment belongs to the caller before linking it.
  if (assignment_id) {
    const [owned] = await sql`
      SELECT 1 FROM app.assignments
      WHERE id = ${assignment_id}::uuid AND user_id = ${user.user_id}::uuid
    `;
    if (!owned) throw new ApiError(403, 'assignment_id does not belong to you');
  }

  const pomodoroCount = pomodoroCountForRange(start, end);

  const [row] = await sql`
    INSERT INTO app.time_blocks (
      user_id, assignment_id, title, starts_at, ends_at, pomodoro_count
    ) VALUES (
      ${user.user_id}::uuid, ${assignment_id ?? null},
      ${title ?? null}, ${starts_at}, ${ends_at}, ${pomodoroCount}
    )
    RETURNING id, user_id, assignment_id, title, starts_at, ends_at,
              pomodoro_count, completed, planned, created_at, updated_at
  `;

  await evaluateAchievements(user.user_id, 'planning');
  return NextResponse.json(row, { status: 201 });
});
