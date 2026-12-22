import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import { studentAssignment, type StudentAssignment } from "./coursework.ts";

const enrolment = z.object({
    type: z.string(),
    computed_current_score: z.number().nullish(),
    computed_current_grade: z.string().nullish(),
    has_grading_periods: z.boolean().nullish(),
    current_grading_period_title: z.string().nullish(),
    current_period_computed_current_score: z.number().nullish(),
    current_period_computed_current_grade: z.string().nullish(),
});

export const courseSummary = z.object({
    id: canvasIdSchema,
    name: z.string(),
    code: z.string(),
    weighted: z.boolean().nullable(),
    hidden: z.boolean(),
    periods: z.boolean(),
    period: z.string().nullable(),
    score: z.number().nullable(),
    grade: z.string().nullable(),
});

export const courseListing = z
    .object({
        id: canvasIdSchema,
        name: z.string(),
        course_code: z.string().nullish(),
        apply_assignment_group_weights: z.boolean().nullish(),
        hide_final_grades: z.boolean().nullish(),
        has_grading_periods: z.boolean().nullish(),
        enrollments: z.array(enrolment).nullish(),
    })
    .transform((course) => {
        const student = course.enrollments?.find((e) => e.type === "student" || e.type === "StudentEnrollment");
        const periods = Boolean(course.has_grading_periods || student?.has_grading_periods);
        const hidden = course.hide_final_grades === true;
        const period = periods && student?.current_grading_period_title ? student.current_grading_period_title : null;
        const score = period ? student?.current_period_computed_current_score : student?.computed_current_score;
        const grade = period ? student?.current_period_computed_current_grade : student?.computed_current_grade;
        return {
            student: course.enrollments?.length ? Boolean(student) : null,
            summary: {
                id: course.id,
                name: course.name,
                code: course.course_code ?? "",
                weighted: course.apply_assignment_group_weights ?? null,
                hidden,
                periods,
                period,
                score: hidden ? null : (score ?? null),
                grade: hidden ? null : (grade ?? null),
            },
        };
    });

export const canvasCourse = courseListing.transform(({ summary }) => summary);

export const gradeGroup = z.object({
    id: canvasIdSchema,
    name: z.string(),
    group_weight: z.number().nonnegative().nullish(),
    rules: z
        .object({
            drop_lowest: z.number().int().nonnegative().nullish(),
            drop_highest: z.number().int().nonnegative().nullish(),
            never_drop: z.array(canvasIdSchema).nullish(),
        })
        .nullish(),
    assignments: z.array(studentAssignment).transform((items) => items.filter((item) => item.published !== false)),
});

export const gradebook = z.object({ course: courseSummary, groups: z.array(gradeGroup) });
export type CourseSummary = z.infer<typeof courseSummary>;
export type Gradebook = z.infer<typeof gradebook>;
export type GradeGroup = z.infer<typeof gradeGroup>;
export type WhatIfScores = Readonly<Record<string, number>>;

export function countsTowardsGrade(item: StudentAssignment) {
    return (
        !item.omit_from_final_grade &&
        !item.submission?.excused &&
        item.grading_type !== "not_graded" &&
        item.points_possible != null
    );
}

export function eligibleAssignments(book: Gradebook) {
    return book.groups
        .filter((group) => !book.course.weighted || group.group_weight)
        .flatMap((group) => group.assignments)
        .filter((item) => countsTowardsGrade(item) && (item.points_possible ?? 0) > 0);
}

export function groupPoints(group: GradeGroup, scores: WhatIfScores, remainingPercent?: number) {
    let earned = 0;
    let possible = 0;
    const rules = group.rules;
    const dropping = rules?.drop_lowest || rules?.drop_highest;
    const candidates: number[] = [];
    let value: number | null = null;
    for (const item of group.assignments) {
        if (!countsTowardsGrade(item)) continue;
        const points = item.points_possible ?? 0;
        const canDrop = dropping && !rules?.never_drop?.includes(item.id);
        // for unequal point values Canvas optimises the group's overall
        // percentage. sorting individual marks would pick the wrong lab
        if (canDrop) {
            if (points <= 0 || (value !== null && value !== points)) return null;
            value = points;
        }
        const mark =
            scores[item.id] ??
            item.submission?.score ??
            (remainingPercent == null ? null : (points * remainingPercent) / 100);
        if (mark == null) continue;
        earned += mark;
        possible += points;
        if (canDrop) candidates.push(mark);
    }
    if (!value || candidates.length < 2) return { earned, possible, dropped: 0 };
    candidates.sort((a, b) => a - b);
    // Canvas keeps at least one droppable score and applies the low rule first
    const low = Math.min(rules?.drop_lowest ?? 0, candidates.length - 1);
    const requestedHigh = rules?.drop_highest ?? 0;
    const high = low + requestedHigh < candidates.length ? requestedHigh : 0;
    const removed = [...candidates.slice(0, low), ...candidates.slice(candidates.length - high)];
    for (const mark of removed) earned -= mark;
    return { earned, possible: possible - removed.length * value, dropped: removed.length };
}

function percentage(book: Gradebook, scores: WhatIfScores, remainingPercent?: number) {
    let total = 0;
    let denominator = 0;
    for (const group of book.groups) {
        const points = groupPoints(group, scores, remainingPercent);
        if (!points) return null;
        const { earned, possible } = points;
        if (book.course.weighted) {
            if (!possible || !group.group_weight) continue;
            total += (earned / possible) * group.group_weight;
            denominator += group.group_weight;
        } else {
            total += earned;
            denominator += possible;
        }
    }
    // Canvas redistributes ungraded weights, but keeps extra credit above 100%
    if (book.course.weighted) denominator = Math.min(denominator, 100);
    return denominator ? (total / denominator) * 100 : null;
}

export function estimateRestriction(book: Gradebook) {
    const { course, groups } = book;
    if (course.hidden) return "hidden";
    if (course.periods) return "periods";
    if (groups.some((g) => (g.rules?.drop_highest || g.rules?.drop_lowest) && !groupPoints(g, {}))) return "drops";
    if (course.weighted == null || (course.weighted && groups.some((g) => g.group_weight == null))) return "weights";
    const baseline = percentage(book, {});
    if (course.score != null && (baseline == null || Math.abs(course.score - baseline) > 0.05)) return "mismatch";
    if (course.score == null && (baseline != null || course.grade != null)) return "unavailable";
    return null;
}

export function estimateGrade(book: Gradebook, scores: WhatIfScores, remainingPercent?: number) {
    if (estimateRestriction(book)) return null;
    return percentage(book, scores, remainingPercent);
}

function minimumScore(max: number, target: number, projected: (points: number) => number | null) {
    const full = projected(max);
    if (full == null) return null;
    if (target > full + 1e-8) return { reachable: false, best: full } as const;
    // the mark at which a lab stops being dropped makes the projection non-linear
    let low = 0;
    let high = Math.ceil(max);
    while (low < high) {
        const mid = low + Math.floor((high - low) / 2);
        const grade = projected(mid);
        if (grade == null) return null;
        if (grade + 1e-8 >= target) high = mid;
        else low = mid + 1;
    }
    return { reachable: true, points: Math.min(max, low) } as const;
}

export function targetMark(book: Gradebook, scores: WhatIfScores, assignmentId: string | null, target: number) {
    if (estimateRestriction(book)) return null;
    const items = eligibleAssignments(book);
    if (!assignmentId) {
        if (!items.some((item) => item.submission?.score == null && scores[item.id] == null)) return null;
        const needed = minimumScore(1000, target, (tenths) => percentage(book, scores, tenths / 10));
        if (!needed?.reachable) return needed;
        return { reachable: true, needed_percent_on_remaining: needed.points / 10 } as const;
    }
    const max = items.find((item) => item.id === assignmentId)?.points_possible;
    if (!max || !Number.isSafeInteger(Math.ceil(max))) return null;
    return minimumScore(max, target, (points) => percentage(book, { ...scores, [assignmentId]: points }));
}
