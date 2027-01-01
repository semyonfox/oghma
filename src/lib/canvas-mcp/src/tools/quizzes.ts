import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";

export const quizTools: ToolDef[] = [
    canvasTool({
        name: "canvas_list_quizzes",
        description: "List quizzes for a course. Optionally filter by search_term.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            search_term: z.string().optional(),
        }),
        request: ({ course_id, search_term }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/quizzes`, {
                per_page: 100,
                search_term: search_term || undefined,
            }),
    }),
    canvasTool({
        name: "canvas_get_quiz",
        description: "Get details for a single quiz by course and quiz ID.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            quiz_id: canvasIdSchema,
        }),
        request: ({ course_id, quiz_id }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/quizzes/${quiz_id}`, {}),
    }),
    canvasTool({
        name: "canvas_list_my_quiz_submissions",
        description:
            "List submissions for a quiz. Filtered to the authenticated student. Includes score and attempt data.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            quiz_id: canvasIdSchema,
        }),
        request: ({ course_id, quiz_id }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/quizzes/${quiz_id}/submissions`, {
                per_page: 100,
            }),
    }),
    canvasTool({
        name: "canvas_get_my_quiz_submission",
        description:
            "Get the authenticated student's latest submission for a quiz, including score and attempts.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            quiz_id: canvasIdSchema,
        }),
        request: ({ course_id, quiz_id }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/quizzes/${quiz_id}/submissions/self`, {}),
    }),

    // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    // except the question listings, which canvas itself gates by role
    canvasTool({
        name: "canvas_create_quiz",
        description: "Create a quiz in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            title: z.string(),
            quiz_type: z.enum(["practice_quiz", "assignment", "graded_survey", "survey"]).optional(),
            time_limit: z.number().int().positive().optional(),
            allowed_attempts: z.number().int().optional(),
            published: z.boolean().optional(),
        }),
        request: ({ course_id, ...fields }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/quizzes`, { quiz: fields }),
    }),
    canvasTool({
        name: "canvas_update_quiz",
        description: "Update a quiz in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            quiz_id: canvasIdSchema,
            title: z.string().optional(),
            quiz_type: z.enum(["practice_quiz", "assignment", "graded_survey", "survey"]).optional(),
            time_limit: z.number().int().positive().optional(),
            allowed_attempts: z.number().int().optional(),
            published: z.boolean().optional(),
        }),
        request: ({ course_id, quiz_id, ...fields }, canvas) =>
            canvas.put(`/api/v1/courses/${course_id}/quizzes/${quiz_id}`, { quiz: fields }),
    }),
    canvasTool({
        name: "canvas_delete_quiz",
        description: "Delete a quiz from a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            quiz_id: canvasIdSchema,
        }),
        request: ({ course_id, quiz_id }, canvas) =>
            canvas.delete(`/api/v1/courses/${course_id}/quizzes/${quiz_id}`),
    }),
    canvasTool({
        name: "canvas_list_quiz_questions",
        description: "List questions for a quiz. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            quiz_id: canvasIdSchema,
        }),
        request: ({ course_id, quiz_id }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/quizzes/${quiz_id}/questions`, {
                per_page: 100,
            }),
    }),
    canvasTool({
        name: "canvas_create_quiz_question",
        description: "Create a question in a quiz. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            quiz_id: canvasIdSchema,
            question_name: z.string().optional(),
            question_text: z.string(),
            question_type: z.string(),
            points_possible: z.number().optional(),
        }),
        request: ({ course_id, quiz_id, question_name, question_text, question_type, points_possible }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/quizzes/${quiz_id}/questions`, {
                question: { question_text, question_type, question_name, points_possible },
            }),
    }),
    canvasTool({
        name: "canvas_update_quiz_question",
        description: "Update a question in a quiz. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            quiz_id: canvasIdSchema,
            question_id: canvasIdSchema,
            question_name: z.string().optional(),
            question_text: z.string().optional(),
            points_possible: z.number().optional(),
        }),
        request: ({ course_id, quiz_id, question_id, question_name, question_text, points_possible }, canvas) =>
            canvas.put(`/api/v1/courses/${course_id}/quizzes/${quiz_id}/questions/${question_id}`, {
                question: { question_name, question_text, points_possible },
            }),
    }),
    canvasTool({
        name: "canvas_delete_quiz_question",
        description: "Delete a question from a quiz. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            quiz_id: canvasIdSchema,
            question_id: canvasIdSchema,
        }),
        request: ({ course_id, quiz_id, question_id }, canvas) =>
            canvas.delete(`/api/v1/courses/${course_id}/quizzes/${quiz_id}/questions/${question_id}`),
    }),
    canvasTool({
        name: "canvas_list_quiz_question_groups",
        description: "List question groups for a quiz. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            quiz_id: canvasIdSchema,
        }),
        request: ({ course_id, quiz_id }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/quizzes/${quiz_id}/groups`, {
                per_page: 100,
            }),
    }),
    canvasTool({
        name: "canvas_start_quiz_attempt",
        description:
            "Start a new attempt at a quiz as the authenticated student. This uses up an allowed attempt and may start a timer.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            quiz_id: canvasIdSchema,
        }),
        request: ({ course_id, quiz_id }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/quizzes/${quiz_id}/submissions`),
    }),
];
