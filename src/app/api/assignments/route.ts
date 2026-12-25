import { NextResponse } from "next/server";
import { withErrorHandler, requireAuth, parseJson } from "@/lib/api-error";
import sql from "@/database/pgsql";
import { effectiveStatus } from "@/lib/assignments/effective-status";
import { assignmentCreateSchema, validateBody } from "@/lib/validations/schemas";

export const GET = withErrorHandler(async (request) => {
  const user = await requireAuth();

  const url = new URL(request.url);
  const searchParams = url.searchParams;
  const status = searchParams.get("status");
  const course = searchParams.get("course");
  const includeAll = searchParams.get("all") === "1";
  const includeArchived = searchParams.get("includeArchived") === "1";
  const windowDaysParam = Number(url.searchParams.get("windowDays") ?? "120");
  const windowDays = Number.isFinite(windowDaysParam)
    ? Math.min(Math.max(windowDaysParam, 1), 730)
    : 120;
  const cutoffIso = new Date(Date.now() - windowDays * 86400000).toISOString();

  // build WHERE dynamically instead of 8 separate query branches
  const conditions = [sql`a.user_id = ${user.user_id}::uuid`];
  if (status) conditions.push(sql`${effectiveStatus()} = ${status}`);
  if (course) conditions.push(sql`a.course_name = ${course}`);
  if (!includeAll) {
    conditions.push(sql`(
      a.source <> 'canvas'
      OR a.status IN ('upcoming', 'in_progress')
      OR a.due_at >= ${cutoffIso}::timestamptz
      OR a.submitted_at >= ${cutoffIso}::timestamptz
      OR a.graded_at >= ${cutoffIso}::timestamptz
    )`);
  }
  if (!includeArchived) {
    conditions.push(sql`NOT app.course_archived(a.user_id, a.canvas_course_id)`);
  }

  const where = conditions.reduce((a, c) => sql`${a} AND ${c}`);
  const rows = await sql`
    SELECT a.id, a.user_id, a.canvas_domain,
           a.canvas_course_id::text AS canvas_course_id,
           a.canvas_assignment_id::text AS canvas_assignment_id,
           a.title, a.description, a.course_name, a.course_color,
           -- older databases kept these as NUMERIC, which postgres.js returns as strings
           a.due_at, a.previous_due_at, a.unlock_at, a.lock_at, a.estimated_hours::float8 AS estimated_hours, a.logged_hours::float8 AS logged_hours, a.source, a.assignment_type,
           ${effectiveStatus()} AS status,
           a.submitted_at, a.score::float8 AS score, a.points_possible::float8 AS points_possible,
           a.graded_at, a.grade,
           (SELECT COALESCE(SUM(EXTRACT(EPOCH FROM tb.ends_at - GREATEST(tb.starts_at, now())) / 60), 0)::float8
            FROM app.time_blocks tb
            WHERE tb.assignment_id = a.id AND tb.user_id = ${user.user_id}::uuid
              AND NOT tb.completed AND tb.ends_at > now()) AS planned_minutes,
           (SELECT jsonb_build_object('comments', f.comments, 'rubric', f.rubric)
            FROM app.assignment_feedback f WHERE f.assignment_id = a.id AND f.user_id = ${user.user_id}::uuid) AS feedback,
           a.created_at, a.updated_at
    FROM app.assignments a
    WHERE ${where}
    ORDER BY due_at ASC NULLS LAST, created_at DESC
  `;

  return NextResponse.json(rows);
});

export const POST = withErrorHandler(async (request) => {
  const user = await requireAuth();

  const validation = validateBody(assignmentCreateSchema, await parseJson(request));
  if (!validation.success) return validation.response;
  const { title, course_name, course_color, due_at, estimated_hours, description } = validation.data;

  const dueDate = due_at ? new Date(due_at) : null;
  const initialStatus =
    dueDate && !Number.isNaN(dueDate.getTime()) && dueDate.getTime() < Date.now()
      ? "late"
      : "upcoming";

  const [row] = await sql`
    INSERT INTO app.assignments (
      user_id, title, description, course_name, course_color,
      due_at, estimated_hours, source, assignment_type, status
    ) VALUES (
      ${user.user_id}::uuid, ${title}, ${description ?? null},
      ${course_name ?? null}, ${course_color ?? null},
      ${due_at ?? null}, ${estimated_hours ?? null}, 'manual', 'manual', ${initialStatus}
    )
    RETURNING id, user_id,
              canvas_course_id::text AS canvas_course_id,
              canvas_assignment_id::text AS canvas_assignment_id,
              title, description, course_name, course_color,
              due_at, estimated_hours::float8 AS estimated_hours, logged_hours::float8 AS logged_hours, source, assignment_type, status,
              submitted_at, score::float8 AS score, points_possible::float8 AS points_possible,
              created_at, updated_at
  `;

  return NextResponse.json(row, { status: 201 });
});
