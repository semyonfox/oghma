import { z } from "zod";
import { canvasIdSchema, canvasUserIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";

export const submissionTools: ToolDef[] = [
    canvasTool({
        name: "canvas_get_my_submission",
        description:
            "Get the authenticated student's own submission for a specific assignment. Supports include[] for submission_comments, rubric_assessment, and submission_history.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        request: ({ course_id, assignment_id, include }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/assignments/${assignment_id}/submissions/self`, {
                include,
            }),
    }),
    canvasTool({
        name: "canvas_list_my_submissions",
        description:
            "List the authenticated student's submissions for a course. Defaults to student_ids=[self]. Optionally filter by workflow_state (submitted, graded, pending_review) or include[] fields.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            student_ids: z.array(canvasUserIdSchema).optional(),
            workflow_state: z.enum(["submitted", "unsubmitted", "graded", "pending_review"]).optional(),
            include: z.array(z.string()).optional(),
        }),
        request: ({ course_id, student_ids, workflow_state, include }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/students/submissions`, {
                per_page: 100,
                student_ids: student_ids ?? ["self"],
                workflow_state,
                include,
            }),
    }),
    canvasTool({
        name: "canvas_get_submission_comments",
        description:
            "Get submission comments for a specific assignment submission. Defaults to the authenticated student's own submission (user_id=self). Wraps include[]=submission_comments.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            user_id: canvasUserIdSchema.optional(),
        }),
        request: ({ course_id, assignment_id, user_id }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/assignments/${assignment_id}/submissions/${user_id ?? "self"}`, {
                include: ["submission_comments"],
            }),
    }),
    canvasTool({
        name: "canvas_list_peer_reviews_todo",
        description:
            "List peer review todo items for the authenticated student by querying the user todo list and filtering for type=reviewing.",
        inputSchema: z.object({}),
        request: async (_args, canvas) => {
            const todo = await canvas.get("/api/v1/users/self/todo", {});
            // filter to reviewing items only; todo may be an array or non-array
            return Array.isArray(todo)
                ? todo.filter((item: Record<string, unknown>) => item.type === "reviewing")
                : todo;
        },
    }),
    canvasTool({
        name: "canvas_list_peer_reviews_for_assignment",
        description:
            "List peer reviews assigned for a specific assignment. Supports include[] for submission_comments and user details.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        request: ({ course_id, assignment_id, include }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/assignments/${assignment_id}/peer_reviews`, {
                per_page: 100,
                include,
            }),
    }),

    // file and media submissions need a multi-step upload flow, so they are
    // rejected by the schema rather than reported as done without submitting
    canvasTool({
        name: "canvas_submit_assignment",
        description:
            "Submit the authenticated student's own work for an assignment as online_text_entry (send body as HTML) " +
            "or online_url (send url). File uploads and media recordings are not supported.",
        inputSchema: z
            .object({
                course_id: canvasIdSchema,
                assignment_id: canvasIdSchema,
                submission_type: z.enum(["online_text_entry", "online_url"]),
                body: z.string().min(1).optional(),
                url: z.url({ protocol: /^https?$/ }).optional(),
            })
            .superRefine((args, ctx) => {
                if (args.submission_type === "online_text_entry" && args.body === undefined) {
                    ctx.addIssue({ code: "custom", path: ["body"], message: "body is required for online_text_entry" });
                }
                if (args.submission_type === "online_url" && args.url === undefined) {
                    ctx.addIssue({ code: "custom", path: ["url"], message: "url is required for online_url" });
                }
            }),
        request: ({ course_id, assignment_id, submission_type, body, url }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/assignments/${assignment_id}/submissions`, {
                submission: {
                    submission_type,
                    ...(submission_type === "online_text_entry" ? { body } : { url }),
                },
            }),
    }),

    // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    canvasTool({
        name: "canvas_grade_submission",
        description: "Grade a student's submission for an assignment. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            user_id: canvasIdSchema,
            posted_grade: z.string().optional(),
            excuse: z.boolean().optional(),
        }),
        request: ({ course_id, assignment_id, user_id, posted_grade, excuse }, canvas) =>
            canvas.put(`/api/v1/courses/${course_id}/assignments/${assignment_id}/submissions/${user_id}`, {
                submission: { posted_grade, excuse },
            }),
    }),
    canvasTool({
        name: "canvas_bulk_grade_submissions",
        description: "Bulk update grades for multiple submissions on an assignment. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            grade_data: z.record(z.string(), z.object({ posted_grade: z.string() })),
        }),
        request: ({ course_id, assignment_id, grade_data }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/assignments/${assignment_id}/submissions/update_grades`, {
                grade_data,
            }),
    }),
    canvasTool({
        name: "canvas_post_submission_comment",
        description: "Post a comment on a student's submission for an assignment. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            user_id: canvasIdSchema,
            comment: z.string(),
        }),
        request: ({ course_id, assignment_id, user_id, comment }, canvas) =>
            canvas.put(`/api/v1/courses/${course_id}/assignments/${assignment_id}/submissions/${user_id}`, {
                comment: { text_comment: comment },
            }),
    }),
    canvasTool({
        name: "canvas_list_section_submissions",
        description: "List all submissions for a section across assignments. Requires educator permissions.",
        inputSchema: z.object({
            section_id: canvasIdSchema,
            assignment_ids: z.array(canvasIdSchema).optional(),
            workflow_state: z.enum(["submitted", "unsubmitted", "graded", "pending_review"]).optional(),
            include: z.array(z.string()).optional(),
        }),
        request: ({ section_id, assignment_ids, workflow_state, include }, canvas) =>
            canvas.collectPaginated(`/api/v1/sections/${section_id}/students/submissions`, {
                per_page: 100,
                assignment_ids,
                workflow_state,
                include,
            }),
    }),
];
