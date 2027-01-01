import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";
import { courseworkWindow, mergeCoursework, workStatus } from "./coursework.ts";

export const assignmentTools: ToolDef[] = [
    canvasTool({
        name: "canvas_list_my_coursework",
        description:
            "Show outstanding planner work from the last 14 days and next 30 days, plus older missing work Canvas still accepts. Pass status=all for submitted, graded and excused work. A planner tick is not proof of submission.",
        inputSchema: z.object({
            course_ids: z.array(canvasIdSchema).max(100).optional(),
            days_back: z.number().int().min(0).max(365).optional(),
            days_ahead: z.number().int().min(0).max(365).optional(),
            status: z.enum(["todo", "all"]).default("todo"),
        }),
        request: async ({ course_ids, days_back, days_ahead, status }, canvas) => {
            const now = Date.now();
            const window = courseworkWindow(now, days_ahead, days_back);
            const [planner, missing] = await Promise.all([
                canvas.collectPaginated("/api/v1/planner/items", {
                    ...window, per_page: 100, context_codes: course_ids?.map(id => `course_${id}`),
                }),
                canvas.collectPaginated("/api/v1/users/self/missing_submissions", {
                    include: ["course"], filter: ["submittable"], per_page: 100, course_ids,
                }),
            ]);
            const items = mergeCoursework(planner, missing)
                .filter(item => !course_ids || course_ids.includes(item.course_id))
                .map(item => ({ ...item, status: workStatus(item, now) }))
                .filter(item => status === "all" || ["missing", "redo", "overdue", "upcoming", "undated"].includes(item.status));
            return { ...window, items };
        },
    }),
    canvasTool({
        name: "canvas_list_assignments",
        description:
            "List assignments for a course, with optional bucket filter (upcoming, overdue, past, etc.) and search.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            bucket: z
                .enum(["past", "overdue", "undated", "ungraded", "unsubmitted", "upcoming", "future"])
                .optional(),
            include: z.array(z.string()).optional(),
            search_term: z.string().optional(),
        }),
        request: ({ course_id, bucket, include, search_term }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/assignments`, {
                per_page: 100,
                bucket,
                include,
                search_term: search_term || undefined,
            }),
    }),
    canvasTool({
        name: "canvas_get_assignment",
        description: "Get full details for a single assignment by course and assignment ID.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        request: ({ course_id, assignment_id, include }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/assignments/${assignment_id}`, { include }),
    }),
    canvasTool({
        name: "canvas_list_assignment_groups",
        description: "List assignment groups for a course, optionally including assignments and submissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        request: ({ course_id, include }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/assignment_groups`, {
                per_page: 100,
                include,
            }),
    }),
    canvasTool({
        name: "canvas_list_missing_assignments",
        description:
            "List missing submissions for the authenticated student, with optional course and filter constraints.",
        inputSchema: z.object({
            course_ids: z.array(canvasIdSchema).optional(),
            include: z.array(z.string()).optional(),
            filter: z.array(z.string()).optional(),
        }),
        request: ({ course_ids, include, filter }, canvas) =>
            canvas.get("/api/v1/users/self/missing_submissions", { course_ids, include, filter }),
    }),

    // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    canvasTool({
        name: "canvas_create_assignment",
        description: "Create a new assignment in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            name: z.string(),
            submission_types: z.array(z.string()).optional(),
            due_at: z.string().optional(),
            points_possible: z.number().optional(),
        }),
        request: ({ course_id, name, submission_types, due_at, points_possible }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/assignments`, {
                assignment: { name, submission_types, due_at: due_at || undefined, points_possible },
            }),
    }),
    canvasTool({
        name: "canvas_update_assignment",
        description: "Update an existing assignment in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            name: z.string().optional(),
            due_at: z.string().optional(),
            points_possible: z.number().optional(),
        }),
        request: ({ course_id, assignment_id, name, due_at, points_possible }, canvas) =>
            canvas.put(`/api/v1/courses/${course_id}/assignments/${assignment_id}`, {
                assignment: { name: name || undefined, due_at: due_at || undefined, points_possible },
            }),
    }),
    canvasTool({
        name: "canvas_delete_assignment",
        description: "Delete an assignment from a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
        }),
        request: ({ course_id, assignment_id }, canvas) =>
            canvas.delete(`/api/v1/courses/${course_id}/assignments/${assignment_id}`),
    }),
    canvasTool({
        name: "canvas_create_assignment_group",
        description: "Create an assignment group in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            name: z.string(),
            group_weight: z.number().optional(),
        }),
        request: ({ course_id, name, group_weight }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/assignment_groups`, { name, group_weight }),
    }),
    canvasTool({
        name: "canvas_bulk_update_assignment_dates",
        description: "Bulk update due dates for multiple assignments in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_dates: z.array(z.object({
                id: canvasIdSchema,
                due_at: z.string().optional(),
                lock_at: z.string().optional(),
                unlock_at: z.string().optional(),
            })),
        }),
        request: ({ course_id, assignment_dates }, canvas) =>
            canvas.put(`/api/v1/courses/${course_id}/assignments/bulk_update`, assignment_dates),
    }),
    canvasTool({
        name: "canvas_assign_peer_review",
        description: "Assign a peer review for an assignment to a specific reviewer. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            reviewer_id: canvasIdSchema,
            reviewee_id: canvasIdSchema,
        }),
        request: ({ course_id, assignment_id, reviewer_id, reviewee_id }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/assignments/${assignment_id}/peer_reviews`, {
                user_id: reviewer_id,
                reviewee_id,
            }),
    }),
];
