import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { defineTool, jsonResult } from "./types.ts";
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
    defineTool({
        name: "canvas_get_my_grades",
        description:
            "Get the authenticated student's grades across courses. Returns enrollment objects that include current_score, final_score, current_grade, final_grade, and grading-period fields. Optional filters: course_id (single course), state (active|completed|invited — defaults to active+invited), limit (cap result count). Use this for any 'what are my grades' question.",
        inputSchema: z.object({
            course_id: canvasIdSchema.optional(),
            state: z.array(z.enum(["active", "invited", "completed", "inactive"])).optional(),
            limit: z.number().int().positive().optional(),
        }),
        handler: async (args, { canvas }) => {
            const enrollments = await canvas.collectPaginated<Record<string, unknown>>(
                "/api/v1/users/self/enrollments",
                {
                    per_page: 100,
                    ...(args.course_id ? { course_id: args.course_id } : {}),
                    ...(args.state ? { state: args.state } : {}),
                },
            );
            const result = args.limit !== undefined ? enrollments.slice(0, args.limit) : enrollments;
            return jsonResult(result);
        },
    }),
    defineTool({
        name: "canvas_get_assignment_feedback",
        description:
            "Get grading feedback for a specific assignment submission, including submission comments and rubric assessment.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const submission = await canvas.get(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}/submissions/self`,
                {
                    include: args.include ?? ["submission_comments", "rubric_assessment"],
                },
            );
            return jsonResult(submission);
        },
    }),
    defineTool({
        name: "canvas_get_grading_standards",
        description:
            "Get grading standards (letter-grade thresholds) for a course.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
        }),
        handler: async (args, { canvas }) => {
            const standards = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/grading_standards`,
                { per_page: 100 },
            );
            return jsonResult(standards);
        },
    }),

    // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    defineTool({
        name: "canvas_get_all_students_status",
        description: "List all student submissions for a course across assignments. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            workflow_state: z.enum(["submitted", "unsubmitted", "graded", "pending_review"]).optional(),
            include: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const submissions = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/students/submissions`,
                {
                    per_page: 100,
                    student_ids: ["all"],
                    ...(args.workflow_state ? { workflow_state: args.workflow_state } : {}),
                    ...(args.include ? { include: args.include } : {}),
                },
            );
            return jsonResult(submissions);
        },
    }),
    defineTool({
        name: "canvas_get_comprehensive_status",
        description: "Composite grade + submission roll-up for all students in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
        }),
        handler: async (args, { canvas }) => {
            const [enrollments, submissions] = await Promise.all([
                canvas.collectPaginated(`/api/v1/courses/${args.course_id}/enrollments`, {
                    per_page: 100,
                    type: ["StudentEnrollment"],
                    include: ["grades"],
                }),
                canvas.collectPaginated(`/api/v1/courses/${args.course_id}/students/submissions`, {
                    per_page: 100,
                    student_ids: ["all"],
                }),
            ]);
            return jsonResult({ enrollments, submissions });
        },
    }),
];
