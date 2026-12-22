import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { defineTool, jsonResult } from "./types.ts";
import { courseworkWindow, mergeCoursework, workStatus } from "./coursework.ts";

export const assignmentTools: ToolDef[] = [
    defineTool({
        name: "canvas_list_my_coursework",
        description:
            "Show outstanding planner work from the last 14 days and next 30 days, plus older missing work Canvas still accepts. Pass status=all for submitted, graded and excused work. A planner tick is not proof of submission.",
        inputSchema: z.object({
            course_ids: z.array(canvasIdSchema).max(100).optional(),
            days_back: z.number().int().min(0).max(365).optional(),
            days_ahead: z.number().int().min(0).max(365).optional(),
            status: z.enum(["todo", "all"]).default("todo"),
        }),
        handler: async (args, { canvas }) => {
            const now = Date.now();
            const window = courseworkWindow(now, args.days_ahead, args.days_back);
            const courses = args.course_ids;
            const [planner, missing] = await Promise.all([
                canvas.collectPaginated("/api/v1/planner/items", {
                    ...window, per_page: 100, context_codes: courses?.map(id => `course_${id}`),
                }),
                canvas.collectPaginated("/api/v1/users/self/missing_submissions", {
                    include: ["course"], filter: ["submittable"], per_page: 100, course_ids: courses,
                }),
            ]);
            const items = mergeCoursework(planner, missing)
                .filter(item => !courses || courses.includes(item.course_id))
                .map(item => ({ ...item, status: workStatus(item, now) }))
                .filter(item => args.status === "all" || ["missing", "redo", "overdue", "upcoming", "undated"].includes(item.status));
            return jsonResult({ ...window, items });
        },
    }),
    defineTool({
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
        handler: async (args, { canvas }) => {
            const assignments = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/assignments`,
                {
                    per_page: 100,
                    ...(args.bucket ? { bucket: args.bucket } : {}),
                    ...(args.include ? { include: args.include } : {}),
                    ...(args.search_term ? { search_term: args.search_term } : {}),
                },
            );
            return jsonResult(assignments);
        },
    }),
    defineTool({
        name: "canvas_get_assignment",
        description: "Get full details for a single assignment by course and assignment ID.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const assignment = await canvas.get(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}`,
                {
                    ...(args.include ? { include: args.include } : {}),
                },
            );
            return jsonResult(assignment);
        },
    }),
    defineTool({
        name: "canvas_list_assignment_groups",
        description: "List assignment groups for a course, optionally including assignments and submissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const groups = await canvas.collectPaginated(
                `/api/v1/courses/${args.course_id}/assignment_groups`,
                {
                    per_page: 100,
                    ...(args.include ? { include: args.include } : {}),
                },
            );
            return jsonResult(groups);
        },
    }),
    defineTool({
        name: "canvas_list_missing_assignments",
        description:
            "List missing submissions for the authenticated student, with optional course and filter constraints.",
        inputSchema: z.object({
            course_ids: z.array(canvasIdSchema).optional(),
            include: z.array(z.string()).optional(),
            filter: z.array(z.string()).optional(),
        }),
        handler: async (args, { canvas }) => {
            const missing = await canvas.get("/api/v1/users/self/missing_submissions", {
                ...(args.course_ids ? { course_ids: args.course_ids } : {}),
                ...(args.include ? { include: args.include } : {}),
                ...(args.filter ? { filter: args.filter } : {}),
            });
            return jsonResult(missing);
        },
    }),

    // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    defineTool({
        name: "canvas_create_assignment",
        description: "Create a new assignment in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            name: z.string(),
            submission_types: z.array(z.string()).optional(),
            due_at: z.string().optional(),
            points_possible: z.number().optional(),
        }),
        handler: async (args, { canvas }) => {
            const assignment = await canvas.post(
                `/api/v1/courses/${args.course_id}/assignments`,
                {
                    assignment: {
                        name: args.name,
                        ...(args.submission_types ? { submission_types: args.submission_types } : {}),
                        ...(args.due_at ? { due_at: args.due_at } : {}),
                        ...(args.points_possible !== undefined ? { points_possible: args.points_possible } : {}),
                    },
                },
            );
            return jsonResult(assignment);
        },
    }),
    defineTool({
        name: "canvas_update_assignment",
        description: "Update an existing assignment in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            name: z.string().optional(),
            due_at: z.string().optional(),
            points_possible: z.number().optional(),
        }),
        handler: async (args, { canvas }) => {
            const assignment = await canvas.put(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}`,
                {
                    assignment: {
                        ...(args.name ? { name: args.name } : {}),
                        ...(args.due_at ? { due_at: args.due_at } : {}),
                        ...(args.points_possible !== undefined ? { points_possible: args.points_possible } : {}),
                    },
                },
            );
            return jsonResult(assignment);
        },
    }),
    defineTool({
        name: "canvas_delete_assignment",
        description: "Delete an assignment from a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
        }),
        handler: async (args, { canvas }) => {
            const result = await canvas.delete(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}`,
            );
            return jsonResult(result);
        },
    }),
    defineTool({
        name: "canvas_create_assignment_group",
        description: "Create an assignment group in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            name: z.string(),
            group_weight: z.number().optional(),
        }),
        handler: async (args, { canvas }) => {
            const group = await canvas.post(
                `/api/v1/courses/${args.course_id}/assignment_groups`,
                {
                    name: args.name,
                    ...(args.group_weight !== undefined ? { group_weight: args.group_weight } : {}),
                },
            );
            return jsonResult(group);
        },
    }),
    defineTool({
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
        handler: async (args, { canvas }) => {
            const result = await canvas.put(
                `/api/v1/courses/${args.course_id}/assignments/bulk_update`,
                args.assignment_dates,
            );
            return jsonResult(result);
        },
    }),
    defineTool({
        name: "canvas_assign_peer_review",
        description: "Assign a peer review for an assignment to a specific reviewer. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            reviewer_id: canvasIdSchema,
            reviewee_id: canvasIdSchema,
        }),
        handler: async (args, { canvas }) => {
            const review = await canvas.post(
                `/api/v1/courses/${args.course_id}/assignments/${args.assignment_id}/peer_reviews`,
                {
                    user_id: args.reviewer_id,
                    reviewee_id: args.reviewee_id,
                },
            );
            return jsonResult(review);
        },
    }),
];
