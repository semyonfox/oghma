import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";

const timestamp = z.iso.datetime({ offset: true }).nullish();
const flags = z.object({
    submitted: z.boolean().nullish(),
    graded: z.boolean().nullish(),
    excused: z.boolean().nullish(),
    redo_request: z.boolean().nullish(),
    missing: z.boolean().nullish(),
    late: z.boolean().nullish(),
    has_feedback: z.boolean().nullish(),
    feedback: z.object({ comment: z.string().nullish(), author_name: z.string().nullish() }).nullish(),
    posted_at: timestamp,
    unreleased: z.boolean().nullish(),
});

export const submissionMark = flags
    .extend({
        submitted_at: timestamp,
        graded_at: timestamp,
        workflow_state: z.string().nullish(),
        grade_matches_current_submission: z.boolean().nullish(),
        score: z.number().nullish(),
        grade: z.string().nullish(),
    })
    .transform((item) => {
        if (item.posted_at !== null && !item.excused) return item;
        const unreleased = !item.excused && Boolean(item.unreleased || item.graded || item.workflow_state === "graded");
        return { ...item, grade: null, score: null, graded_at: null, graded: false, unreleased };
    });

export const studentAssignment = z.object({
    id: canvasIdSchema,
    name: z.string(),
    due_at: timestamp,
    unlock_at: timestamp,
    lock_at: timestamp,
    points_possible: z.number().nullish(),
    submission_types: z.array(z.string()).nullish(),
    locked_for_user: z.boolean().nullish(),
    omit_from_final_grade: z.boolean().nullish(),
    grading_type: z.string().nullish(),
    published: z.boolean().optional(),
    submission: submissionMark.nullish(),
});

export type StudentAssignment = z.infer<typeof studentAssignment>;

// a zero awarded for missing work is still actionable, and a previous
// attempt's grade says nothing about whether the latest one was marked
export function workStatus(item: StudentAssignment, now: number) {
    const s = item.submission;
    if (s?.excused) return "excused";
    if (s?.redo_request) return "redo";
    if (s?.missing) return "missing";
    if (s?.grade_matches_current_submission !== false && (s?.score != null || s?.grade || s?.graded)) return "graded";
    if (s?.submitted || s?.submitted_at || s?.workflow_state === "submitted" || s?.workflow_state === "pending_review")
        return "submitted";
    if (item.lock_at && Date.parse(item.lock_at) <= now) return "closed";
    if (item.locked_for_user || (item.unlock_at && Date.parse(item.unlock_at) > now)) return "locked";
    if (item.submission_types?.includes("none")) return "no_submission";
    if (item.due_at && Date.parse(item.due_at) < now) return "overdue";
    return item.due_at ? "upcoming" : "undated";
}

const plannerItem = z.object({
    course_id: canvasIdSchema,
    context_name: z.string().nullish(),
    plannable_type: z.enum(["assignment", "quiz", "discussion_topic"]),
    plannable_id: canvasIdSchema,
    plannable_date: timestamp,
    plannable: z.object({
        title: z.string(),
        assignment_id: canvasIdSchema.nullish(),
        points_possible: z.number().nullish(),
        due_at: timestamp,
    }),
    submissions: z.union([flags, z.literal(false)]).nullish(),
});

export const courseworkItem = studentAssignment.extend({
    course_id: canvasIdSchema,
    course_name: z.string().nullish(),
    kind: z.enum(["assignment", "quiz", "discussion_topic"]),
});

const missingAssignment = studentAssignment.extend({
    course_id: canvasIdSchema,
    course: z.object({ name: z.string().nullish() }).nullish(),
});

export type CourseworkItem = z.infer<typeof courseworkItem>;

export function courseworkWindow(now: number, daysAhead = 30, daysBack = 14) {
    return {
        start_date: new Date(now - daysBack * 86400000).toISOString(),
        end_date: new Date(now + daysAhead * 86400000).toISOString(),
    };
}

export function mergeCoursework(planner: unknown[], missing: unknown[]) {
    const items = new Map<string, CourseworkItem>();
    for (const raw of planner) {
        const parsed = plannerItem.safeParse(raw);
        if (!parsed.success) continue;
        const { course_id, context_name, plannable_type, plannable_id, plannable, submissions, plannable_date } =
            parsed.data;
        // quiz and discussion IDs belong to a different resource in Canvas
        const id = plannable_type === "assignment" ? plannable_id : plannable.assignment_id;
        if (!id) continue;
        items.set(`${course_id}/${id}`, {
            id,
            course_id,
            course_name: context_name,
            kind: plannable_type,
            name: plannable.title,
            due_at: plannable_date ?? plannable.due_at,
            points_possible: plannable.points_possible,
            submission: submissions ? submissionMark.parse(submissions) : null,
        });
    }
    for (const raw of missing) {
        const parsed = missingAssignment.safeParse(raw);
        if (!parsed.success || parsed.data.published === false) continue;
        const { course, ...item } = parsed.data;
        const key = `${item.course_id}/${item.id}`;
        const existing = items.get(key);
        const submission = existing?.submission ?? item.submission;
        if (submission?.submitted || submission?.submitted_at || submission?.excused) continue;
        items.set(key, {
            ...item,
            kind: existing?.kind ?? "assignment",
            course_name: existing?.course_name ?? course?.name,
            due_at: existing?.due_at ?? item.due_at,
            submission: { ...submission, missing: true },
        });
    }
    const due = (a: CourseworkItem) => (a.due_at ? Date.parse(a.due_at) : Infinity);
    return [...items.values()].sort((a, b) => due(a) - due(b) || a.name.localeCompare(b.name));
}
