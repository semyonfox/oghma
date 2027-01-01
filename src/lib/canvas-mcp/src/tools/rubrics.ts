import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";

export const rubricTools: ToolDef[] = [
    canvasTool({
        name: "canvas_list_rubrics",
        description: "List rubrics for a course. Optionally include associations or assessments.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        request: ({ course_id, include }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/rubrics`, { per_page: 100, include }),
    }),
    canvasTool({
        name: "canvas_get_rubric",
        description:
            "Get details for a single rubric by course and rubric ID. " +
            "include[] supports `assessments`, `graded_assessments`, `peer_assessments`. " +
            "style can be `full` or `comments_only`.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            rubric_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
            style: z.enum(["full", "comments_only"]).optional(),
        }),
        request: ({ course_id, rubric_id, include, style }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/rubrics/${rubric_id}`, { include, style }),
    }),
    canvasTool({
        name: "canvas_get_rubric_statistics",
        description:
            "Fetch a rubric with all assessments included and return the raw data for " +
            "client-side statistics (point distributions per criterion).",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            rubric_id: canvasIdSchema,
        }),
        request: ({ course_id, rubric_id }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/rubrics/${rubric_id}`, { include: ["assessments"] }),
    }),
    canvasTool({
        name: "canvas_get_my_rubric_assessment",
        description:
            "Get the authenticated student's rubric assessment for an assignment submission.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
        }),
        request: ({ course_id, assignment_id }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/assignments/${assignment_id}/submissions/self`, {
                include: ["rubric_assessment"],
            }),
    }),

    // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    canvasTool({
        name: "canvas_create_rubric",
        description: "Create a rubric in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            title: z.string(),
            free_form_criterion_comments: z.boolean().optional(),
            criteria: z.array(z.object({
                description: z.string(),
                points: z.number(),
                criterion_use_range: z.boolean().optional(),
            })).optional(),
        }),
        request: ({ course_id, ...fields }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/rubrics`, { rubric: fields }),
    }),
    canvasTool({
        name: "canvas_update_rubric",
        description: "Update a rubric in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            rubric_id: canvasIdSchema,
            title: z.string().optional(),
            free_form_criterion_comments: z.boolean().optional(),
        }),
        request: ({ course_id, rubric_id, ...fields }, canvas) =>
            canvas.put(`/api/v1/courses/${course_id}/rubrics/${rubric_id}`, { rubric: fields }),
    }),
    canvasTool({
        name: "canvas_delete_rubric",
        description: "Delete a rubric from a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            rubric_id: canvasIdSchema,
        }),
        request: ({ course_id, rubric_id }, canvas) =>
            canvas.delete(`/api/v1/courses/${course_id}/rubrics/${rubric_id}`),
    }),
    canvasTool({
        name: "canvas_associate_rubric",
        description: "Associate a rubric with an assignment in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            rubric_id: canvasIdSchema,
            association_id: canvasIdSchema,
            association_type: z.enum(["Assignment", "Course", "Account"]),
            purpose: z.enum(["grading", "bookmark"]).optional(),
        }),
        request: ({ course_id, ...fields }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/rubric_associations`, { rubric_association: fields }),
    }),
    canvasTool({
        name: "canvas_grade_with_rubric",
        description: "Grade a student submission using a rubric. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            assignment_id: canvasIdSchema,
            user_id: canvasIdSchema,
            rubric_assessment: z.record(z.string(), z.object({
                points: z.number().optional(),
                comments: z.string().optional(),
            })),
        }),
        request: ({ course_id, assignment_id, user_id, rubric_assessment }, canvas) =>
            canvas.put(`/api/v1/courses/${course_id}/assignments/${assignment_id}/submissions/${user_id}`, {
                rubric_assessment,
            }),
    }),
];
