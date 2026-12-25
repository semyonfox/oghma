/**
 * Canvas assignment metadata sync
 *
 * Mirrors assignment metadata (title, due date, submission, score) from Canvas
 * into app.assignments for the tracker. File downloads belong to the import
 * pipeline, not this module.
 *
 * Called from:
 *   - Canvas course discovery/processing during background imports
 *   - /api/assignments/sync for on-demand syncs
 */

import logger from "@/lib/logger";
import sql from "@/database/pgsql";
import { withCanvasPublication } from "./execution";
import { canvasIdForBigintColumn } from "./id";
import type { CanvasFeedbackSubmission } from "./assignment-feedback";
import { assignmentFeedback } from "./content-formatting";
import type { CanvasAssignment } from "./client";
import { createAsyncLimiter } from "./async-limiter";
import { canvasContentEnabled } from "@/lib/canvas/content-policy";
import { canvasHostFromInput } from "./institution-search";
import { isRecord } from "@/lib/utils/is-record";
import { submissionMark } from "@/lib/canvas-mcp/src/tools/coursework";
import { getEffectiveAssignmentStatus } from "@/lib/notes/utils/assignment-status";

interface AssignmentClient {
  readonly baseUrl: string;
  getRecentAssignmentFeedback?(courseId: string): Promise<{
    data: CanvasFeedbackSubmission[]; forbidden?: boolean; unauthorized?: boolean; error?: string;
  }>;
  getAssignments(courseId: string): Promise<{
    data: CanvasAssignment[];
    forbidden?: boolean;
    error?: string;
  }>;
}

interface SyncAssignmentOptions {
  // set when knownAssignments is the full Canvas list for the course, not a
  // partial page set from a failed or restricted read
  complete?: boolean;
}

// deterministic color palette for course badges
const COURSE_COLORS = [
  "#7c3aed", // purple
  "#f59e0b", // amber
  "#06b6d4", // cyan
  "#ef4444", // red
  "#22c55e", // green
  "#ec4899", // pink
  "#3b82f6", // blue
  "#f97316", // orange
  "#8b5cf6", // violet
  "#14b8a6", // teal
];

function hashString(str: string) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function hasAttempt(submission: unknown) {
  if (!isRecord(submission)) return false;
  const state = submission.workflow_state;
  return Boolean(submission.submitted_at || submission.excused || state === "submitted" ||
    state === "pending_review" || state === "graded");
}

export function deriveAssignmentType(assignment: unknown) {
  if (!isRecord(assignment)) return "unknown";

  if (assignment.is_quiz_assignment === true) return "quiz";

  const submissionTypes = Array.isArray(assignment.submission_types)
    ? assignment.submission_types
    : [];
  if (submissionTypes.some((type) => type === "online_quiz" || type === "quiz")) {
    return "quiz";
  }

  if (submissionTypes.length > 0) return "assignment";

  return "unknown";
}

export function shouldSyncAssignment(assignment: unknown, now = Date.now()) {
  if (!isRecord(assignment)) return false;
  if (assignment.published === false) return false;
  if (hasAttempt(assignment.submission)) return true;
  if (typeof assignment.due_at !== "string") return false;
  // Canvas also locks work that hasn't opened yet. a quiz can open minutes
  // before it's due, so only skip locked work whose deadline has gone
  return assignment.locked_for_user !== true || Date.parse(assignment.due_at) > now;
}

export async function syncAssignmentMetadata(
  courseId: string,
  userId: string,
  courseTitle: string,
  client: AssignmentClient,
  knownAssignments?: CanvasAssignment[],
  options: SyncAssignmentOptions = {},
) {
  const canvasDomain = canvasHostFromInput(client.baseUrl);
  if (!canvasDomain) {
    logger.warn("canvas assignment sync has no valid instance");
    return { synced: 0, errors: 1, removed: 0 };
  }

  const fetched = knownAssignments
    ? { data: knownAssignments, forbidden: false, error: undefined }
    : await client.getAssignments(courseId);

  if (fetched.error || fetched.forbidden || !fetched.data) {
    logger.warn("canvas assignments unavailable");
    return { synced: 0, errors: 1, removed: 0 };
  }
  const assignments = fetched.data;
  const feedback = new Map<string, CanvasFeedbackSubmission>();
  // comments and rubrics are the student's own record and deliberately sync even
  // when CANVAS_CONTENT_IMPORT pauses lecturer course-material imports
  try {
    const result = await client.getRecentAssignmentFeedback?.(courseId);
    if (result && !result.error && !result.forbidden && !result.unauthorized) {
      for (const item of result.data) feedback.set(String(item.assignment_id), item);
    }
  } catch {
    logger.warn("canvas assignment feedback unavailable");
  }
  // a self-fetched list is complete because the client reports any failed page
  const complete = knownAssignments ? options.complete === true : true;
  const canvasCourseId = canvasIdForBigintColumn(courseId, "Canvas course ID");

  // rows from before 094 whose user was disconnected have no instance. adopt the
  // ones this instance lists, as before 094, so a reconnect doesn't duplicate them
  const adoptableIds = assignments.map((a) => canvasIdForBigintColumn(a.id, "Canvas assignment ID"));
  await withCanvasPublication(() => sql`
    UPDATE app.assignments a SET canvas_domain = ${canvasDomain}, updated_at = NOW()
    WHERE a.user_id = ${userId}::uuid AND a.source = 'canvas' AND a.canvas_domain IS NULL
      AND a.canvas_course_id = ${canvasCourseId}::bigint
      AND a.canvas_assignment_id = ANY(${adoptableIds}::bigint[])
      AND NOT EXISTS (
        SELECT 1 FROM app.assignments b
        WHERE b.user_id = a.user_id AND b.canvas_domain = ${canvasDomain}
          AND b.canvas_assignment_id = a.canvas_assignment_id
      )
  `);

  const courseColor =
    COURSE_COLORS[hashString(courseTitle) % COURSE_COLORS.length];
  const limit = createAsyncLimiter(4);
  const results = await Promise.all(assignments.filter((a) => shouldSyncAssignment(a)).map((a) => limit(async () => {
    try {
      const submission = a.submission && submissionMark.parse(a.submission);
      const needsWork = !submission?.excused && Boolean(submission?.missing || submission?.redo_request);
      const status = hasAttempt(submission) && !needsWork
        ? "done"
        : getEffectiveAssignmentStatus({ status: "upcoming", due_at: a.due_at ?? null });
      const assignmentType = deriveAssignmentType(a);

      // preserve local progress unless Canvas explicitly reopens or completes the task
      await withCanvasPublication(() => sql`
        INSERT INTO app.assignments (
          user_id, canvas_domain, canvas_course_id, canvas_assignment_id,
          title, description, course_name, course_color,
          due_at, unlock_at, lock_at, status, source, assignment_type,
          submitted_at, score, points_possible, graded_at, grade, canvas_checked_at
        ) VALUES (
          ${userId}::uuid, ${canvasDomain}, ${canvasCourseId}::bigint, ${canvasIdForBigintColumn(a.id, "Canvas assignment ID")}::bigint,
          ${a.name}, ${canvasContentEnabled() ? (a.description ?? null) : null}, ${courseTitle}, ${courseColor},
          ${a.due_at ?? null}, ${a.unlock_at ?? null}, ${a.lock_at ?? null}, ${status}, 'canvas', ${assignmentType},
          ${submission?.submitted_at ?? null},
          ${submission?.score ?? null},
          ${a.points_possible ?? null},
          ${submission?.graded_at ?? null}, ${submission?.grade ?? null}, NOW()
        )
        ON CONFLICT (user_id, canvas_domain, canvas_assignment_id)
          WHERE canvas_assignment_id IS NOT NULL
        DO UPDATE SET
          title = EXCLUDED.title,
          course_name = EXCLUDED.course_name,
          course_color = EXCLUDED.course_color,
          -- lecturers can move a date twice, so keep the one the student last saw.
          -- compared by the minute because Canvas swaps 23:59:00 for 23:59:59
          previous_due_at = CASE
            WHEN date_trunc('minute', COALESCE(app.assignments.previous_due_at, app.assignments.due_at))
              = date_trunc('minute', EXCLUDED.due_at) THEN NULL
            ELSE COALESCE(app.assignments.previous_due_at, app.assignments.due_at)
          END,
          due_at = EXCLUDED.due_at,
          unlock_at = EXCLUDED.unlock_at,
          lock_at = EXCLUDED.lock_at,
          status = CASE
            WHEN EXCLUDED.status = 'done' THEN EXCLUDED.status
            WHEN ${needsWork} AND app.assignments.status = 'done' THEN EXCLUDED.status
            WHEN app.assignments.status IN ('in_progress', 'done') THEN app.assignments.status
            ELSE EXCLUDED.status
          END,
          submitted_at = EXCLUDED.submitted_at,
          score = EXCLUDED.score,
          points_possible = EXCLUDED.points_possible,
          graded_at = EXCLUDED.graded_at,
          grade = EXCLUDED.grade,
          canvas_checked_at = NOW(),
          assignment_type = EXCLUDED.assignment_type,
          updated_at = NOW()
      `);
      const item = feedback.get(String(a.id));
      if (item && (item.submission_comments != null || item.rubric_assessment != null)) {
        try {
          const { comments, rubric } = assignmentFeedback(item);
          await withCanvasPublication(() => sql`
            INSERT INTO app.assignment_feedback (assignment_id, user_id, comments, rubric, fetched_at)
            SELECT id, user_id, ${JSON.stringify(comments)}::text::jsonb, ${rubric === null ? null : JSON.stringify(rubric)}::text::jsonb, NOW()
            FROM app.assignments
            WHERE user_id = ${userId}::uuid AND canvas_assignment_id = ${canvasIdForBigintColumn(a.id, "Canvas assignment ID")}::bigint
              AND canvas_course_id = ${canvasCourseId}::bigint AND canvas_domain = ${canvasDomain}
            ON CONFLICT (assignment_id) DO UPDATE SET
              comments = CASE WHEN ${item.submission_comments != null} THEN EXCLUDED.comments ELSE app.assignment_feedback.comments END,
              rubric = CASE WHEN ${item.rubric_assessment !== undefined} THEN EXCLUDED.rubric ELSE app.assignment_feedback.rubric END,
              fetched_at = NOW()
          `);
        } catch {
          logger.warn("canvas assignment feedback upsert unavailable");
        }
      }
      return true;
    } catch (error) {
      logger.error("canvas assignment upsert failed", { error });
      return false;
    }
  })));
  const errors = results.filter((ok) => !ok).length;

  // Canvas never lists deleted or unpublished assignments to students, so a
  // row missing from a complete list is gone. Locked or undated ones are
  // still listed and only skipped above, so they are kept. Time blocks and
  // focus sessions that pointed at a removed row fall back to unlinked.
  let removed = 0;
  if (complete && errors === 0) {
    const listedIds = assignments.map((a) =>
      canvasIdForBigintColumn(a.id, "Canvas assignment ID"));
    const rows = await withCanvasPublication(() => sql`
      DELETE FROM app.assignments
      WHERE user_id = ${userId}::uuid
        AND source = 'canvas'
        AND canvas_domain = ${canvasDomain}
        AND canvas_course_id = ${canvasCourseId}::bigint
        AND NOT (canvas_assignment_id = ANY(${listedIds}::bigint[]))
      RETURNING id
    `);
    removed = rows.length;
  }

  return { synced: results.length - errors, errors, removed };
}
