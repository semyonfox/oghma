import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool, defineTool, jsonResult } from "./types.ts";
import { canvasCourse, eligibleAssignments, estimateGrade, estimateRestriction, gradeGroup, targetMark } from "./gradebook.ts";

export const gradeTools: ToolDef[] = [
    defineTool({
        name: "canvas_get_my_grade_breakdown",
        description:
            "Read released marks by group. what_if replaces points locally. current_percent excludes blank work, final_percent counts it as zero. target_percent calculates the percentage needed on every remaining assignment or the points needed on target_assignment_id alone. Label estimates and quote only Canvas when restricted.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            what_if: z.array(z.object({ assignment_id: canvasIdSchema, score: z.number().nonnegative() })).max(100).optional(),
            target_percent: z.number().min(0).max(100).optional(),
            target_assignment_id: canvasIdSchema.optional(),
        }),
        handler: async (args, { canvas }) => {
            const path = `/api/v1/courses/${args.course_id}`;
            const [raw, groups] = await Promise.all([
                canvas.get(path, { include: ["total_scores", "current_grading_period_scores"] }),
                canvas.collectPaginated(`${path}/assignment_groups`, { include: ["assignments", "submission"], per_page: 100 }),
            ]);
            const book = { course: canvasCourse.parse(raw), groups: gradeGroup.array().parse(groups) };
            const items = new Map(eligibleAssignments(book).map(item => [item.id, item]));
            const scores: Record<string, number> = {};
            for (const { assignment_id, score } of args.what_if ?? []) {
                const item = items.get(assignment_id);
                if (!item || score > (item.points_possible ?? 0)) {
                    return { ...jsonResult({ error: "Choose an included assignment and a mark within its point range." }), isError: true };
                }
                scores[assignment_id] = score;
            }
            if (args.target_assignment_id && (args.target_percent == null || !items.has(args.target_assignment_id))) {
                return { ...jsonResult({ error: "Choose an included target assignment and a target percentage." }), isError: true };
            }
            return jsonResult({
                ...book,
                estimate_restricted: estimateRestriction(book),
                current_percent: estimateGrade(book, scores),
                final_percent: estimateGrade(book, scores, 0),
                target: args.target_percent == null ? undefined
                    : targetMark(book, scores, args.target_assignment_id ?? null, args.target_percent),
            });
        },
    }),
    canvasTool({
        name: "canvas_get_my_grades",
        description:
            "Get the authenticated student's grades across courses. Returns enrollment objects that include current_score, final_score, current_grade, final_grade, and grading-period fields. Optional filters: course_id (single course), state (active|completed|invited — defaults to active+invited), limit (cap result count). Use this for any 'what are my grades' question.",
        inputSchema: z.object({
            course_id: canvasIdSchema.optional(),
            state: z.array(z.enum(["active", "invited", "completed", "inactive"])).optional(),
            limit: z.number().int().positive().optional(),
        }),
        request: async ({ course_id, state, limit }, canvas) => {
            const enrollments = await canvas.collectPaginated("/api/v1/users/self/enrollments", {
                per_page: 100,
                course_id,
                state,
            });
            return enrollments.slice(0, limit);
        },
    }),
    canvasTool({
        name: "canvas_get_assignment_feedback",
        description:
            "Get grading feedback for a specific assignment submission, including submission comments and rubric assessment.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        request: ({ course_id, assignment_id, include }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/assignments/${assignment_id}/submissions/self`, {
                include: include ?? ["submission_comments", "rubric_assessment"],
            }),
    }),
    canvasTool({
        name: "canvas_get_grading_standards",
        description:
            "Get grading standards (letter-grade thresholds) for a course.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
        }),
        request: ({ course_id }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/grading_standards`, { per_page: 100 }),
    }),

    // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    canvasTool({
        name: "canvas_get_all_students_status",
        description: "List all student submissions for a course across assignments. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            workflow_state: z.enum(["submitted", "unsubmitted", "graded", "pending_review"]).optional(),
            include: z.array(z.string()).optional(),
        }),
        request: ({ course_id, workflow_state, include }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/students/submissions`, {
                per_page: 100,
                student_ids: ["all"],
                workflow_state,
                include,
            }),
    }),
    canvasTool({
        name: "canvas_get_comprehensive_status",
        description: "Composite grade + submission roll-up for all students in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
        }),
        request: async ({ course_id }, canvas) => {
            const [enrollments, submissions] = await Promise.all([
                canvas.collectPaginated(`/api/v1/courses/${course_id}/enrollments`, {
                    per_page: 100,
                    type: ["StudentEnrollment"],
                    include: ["grades"],
                }),
                canvas.collectPaginated(`/api/v1/courses/${course_id}/students/submissions`, {
                    per_page: 100,
                    student_ids: ["all"],
                }),
            ]);
            return { enrollments, submissions };
        },
    }),
];
