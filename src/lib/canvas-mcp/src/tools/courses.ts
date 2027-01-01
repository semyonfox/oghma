import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";

export const courseTools: ToolDef[] = [
    canvasTool({
        name: "canvas_list_courses",
        description:
            "List the authenticated user's courses. Canonical endpoint for 'my courses' / 'my classes'. Filter by enrollment_state (active|invited_or_pending|completed). Use include to pull extras like term, teachers, total_students, or current_grading_period_scores.",
        inputSchema: z.object({
            enrollment_state: z.enum(["active", "invited_or_pending", "completed"]).optional(),
            include: z.array(z.string()).optional(),
        }),
        request: ({ enrollment_state, include }, canvas) =>
            canvas.collectPaginated("/api/v1/courses", { per_page: 100, enrollment_state, include }),
    }),
    canvasTool({
        name: "canvas_get_course",
        description: "Get full details for a single course by ID.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        request: ({ course_id, include }, canvas) => canvas.get(`/api/v1/courses/${course_id}`, { include }),
    }),
    canvasTool({
        name: "canvas_list_sections",
        description: "List sections for a course.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
        }),
        request: ({ course_id }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/sections`, { per_page: 100 }),
    }),

    // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    canvasTool({
        name: "canvas_create_course",
        description: "Create a new course in an account. Requires admin permissions.",
        inputSchema: z.object({
            account_id: canvasIdSchema,
            name: z.string(),
            course_code: z.string().optional(),
        }),
        request: ({ account_id, name, course_code }, canvas) =>
            canvas.post(`/api/v1/accounts/${account_id}/courses`, { course: { name, course_code } }),
    }),
];
