import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, requireAuth, withErrorHandler } from "@/lib/api-error";
import { loadCanvasCredentials } from "@/lib/canvas/credentials";
import { canvasHostFromInput } from "@/lib/canvas/institution-search";
import { CanvasClient } from "@/lib/canvas/client";
import { canvasIdSchema } from "@/lib/canvas-mcp/src/tools/canvas-id";
import { courseworkWindow, mergeCoursework } from "@/lib/canvas-mcp/src/tools/coursework";
import { canvasCourse, courseListing, gradeGroup } from "@/lib/canvas-mcp/src/tools/gradebook";
import { CANVAS_ASSIGNMENT_INSTANCE_CONFLICT } from "@/lib/canvas/assignment-conflict";
import { canvasFeedbackSubmissionSchema } from "@/lib/canvas/assignment-feedback";
import { assignmentFeedback } from "@/lib/canvas/content-formatting";
import type { CourseDetails, CourseworkOverview } from "@/lib/canvas/coursework";

const totals = "include[]=total_scores&include[]=current_grading_period_scores";
const query = z.object({
  domain: z.string().optional(),
  courseId: canvasIdSchema.optional(),
  enrolment: z.enum(["active", "completed"]).default("active"),
});
const privateResponse = { headers: { "Cache-Control": "private, no-store" } };

function checkConnection(results: { unauthorized?: boolean }[]) {
  if (results.some((result) => result.unauthorized)) {
    throw new ApiError(409, "Your Canvas token is invalid or expired. Reconnect Canvas in Settings");
  }
}

async function loadCourse(client: CanvasClient, courseId: string): Promise<CourseDetails> {
  const path = `/courses/${courseId}`;
  const [course, groups, submissions] = await Promise.all([
    client.getPath(`${path}?${totals}`),
    client.getPaginatedPath(`${path}/assignment_groups?include[]=assignments&include[]=submission`),
    // Canvas scopes this endpoint to the signed-in student when student_ids is omitted
    client.getPaginatedPath(
      `${path}/students/submissions?include[]=submission_comments&include[]=rubric_assessment&include[]=assignment`,
    ),
  ]);
  checkConnection([course, groups, submissions]);
  if (course.forbidden || groups.forbidden)
    throw new ApiError(403, "Canvas has restricted access to this course");
  const summary = canvasCourse.safeParse(course.data);
  const parsed = gradeGroup.array().safeParse(groups.data);
  if (course.error || groups.error || !summary.success || summary.data.id !== courseId || !parsed.success) {
    throw new ApiError(502, "Could not load this gradebook from Canvas");
  }

  const feedback: NonNullable<CourseDetails["feedback"]> = {};
  const records = canvasFeedbackSubmissionSchema.array().safeParse(submissions.data);
  const available = !submissions.forbidden && !submissions.error && records.success;
  if (available) {
    const visible = new Set(parsed.data.flatMap((group) => group.assignments.map((a) => a.id)));
    for (const submission of records.data) {
      const id = String(submission.assignment_id);
      if (!visible.has(id)) continue;
      const item = assignmentFeedback(submission);
      if (item.comments.length || item.rubric?.length) feedback[id] = item;
    }
  }
  return { course: summary.data, groups: parsed.data, feedback: available ? feedback : null };
}

export const GET = withErrorHandler(async (request) => {
  const user = await requireAuth();
  const params = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!params.success) throw new ApiError(400, "Invalid course selection");
  const credentials = await loadCanvasCredentials(user.user_id);
  const domain = credentials && canvasHostFromInput(credentials.domain);
  if (!domain || !credentials) throw new ApiError(412, "Connect Canvas in Settings");
  const { courseId, enrolment } = params.data;
  const client = new CanvasClient(domain, credentials.token);
  if (courseId) {
    if (params.data.domain !== domain) throw new ApiError(409, CANVAS_ASSIGNMENT_INSTANCE_CONFLICT);
    return NextResponse.json(await loadCourse(client, courseId), privateResponse);
  }

  const window = courseworkWindow(Date.now());
  const current = enrolment === "active";
  const [courses, planner, missing] = await Promise.all([
    client.getPaginatedPath(`/courses?enrollment_state=${enrolment}&include[]=concluded&${totals}`),
    current ? client.getPlannerItems(window.start_date, window.end_date) : null,
    current
      ? client.getPaginatedPath("/users/self/missing_submissions?filter[]=submittable&include[]=course")
      : null,
  ]);
  checkConnection([courses, ...(planner ? [planner] : []), ...(missing ? [missing] : [])]);
  const incomplete: CourseworkOverview["incomplete"] = [];
  // enrollment_type returned 400 at Galway, so check the roles Canvas sent
  const otherRoles = new Set<string>();
  const summaries = courses.data.flatMap((raw) => {
    const course = courseListing.safeParse(raw);
    if (!course.success || course.data.student === null) {
      if (!incomplete.includes("courses")) incomplete.push("courses");
      return [];
    }
    const { student, summary } = course.data;
    if (!student) otherRoles.add(summary.id);
    return student ? [summary] : [];
  });
  if ((courses.error || courses.forbidden) && !incomplete.includes("courses")) incomplete.push("courses");
  if (planner?.error || planner?.forbidden) incomplete.push("planner");
  if (missing?.error || missing?.forbidden) incomplete.push("missing");
  const items = mergeCoursework(planner?.data ?? [], missing?.data ?? []).filter(
    (item) => !otherRoles.has(item.course_id),
  );
  if (!summaries.length && !items.length && incomplete.length === (current ? 3 : 1))
    throw new ApiError(502, "Could not load coursework from Canvas");
  const result: CourseworkOverview = {
    ...window,
    domain,
    courses: summaries,
    incomplete,
    items,
  };
  return NextResponse.json(result, privateResponse);
});
