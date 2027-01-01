import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";

export const discussionTools: ToolDef[] = [
    canvasTool({
        name: "canvas_list_discussion_topics",
        description:
            "List discussion topics for a course. Excludes announcements by default. Optionally filter by search_term or include extra fields.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            only_announcements: z.boolean().optional(),
            search_term: z.string().optional(),
            include: z.array(z.string()).optional(),
        }),
        request: ({ course_id, only_announcements, search_term, include }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/discussion_topics`, {
                per_page: 100,
                only_announcements,
                search_term: search_term || undefined,
                include,
            }),
    }),
    canvasTool({
        name: "canvas_get_discussion_topic",
        description: "Get full details for a single discussion topic by ID within a course.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            topic_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        request: ({ course_id, topic_id, include }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/discussion_topics/${topic_id}`, { include }),
    }),
    canvasTool({
        name: "canvas_get_discussion_view",
        description:
            "Get the full threaded view of a discussion topic including all replies and participants.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            topic_id: canvasIdSchema,
        }),
        request: ({ course_id, topic_id }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/discussion_topics/${topic_id}/view`, {}),
    }),
    canvasTool({
        name: "canvas_list_discussion_entries",
        description: "List top-level entries (posts) for a discussion topic. Paginated.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            topic_id: canvasIdSchema,
        }),
        request: ({ course_id, topic_id }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/discussion_topics/${topic_id}/entries`, {
                per_page: 100,
            }),
    }),
    canvasTool({
        name: "canvas_get_discussion_entry",
        description: "Get a single discussion entry by ID within a topic.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            topic_id: canvasIdSchema,
            entry_id: canvasIdSchema,
        }),
        request: ({ course_id, topic_id, entry_id }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/discussion_topics/${topic_id}/entries/${entry_id}`, {}),
    }),
    canvasTool({
        name: "canvas_post_discussion_entry",
        description: "Post a top-level reply to a discussion topic as the authenticated user.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            topic_id: canvasIdSchema,
            message: z.string().min(1),
        }),
        request: ({ course_id, topic_id, message }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/discussion_topics/${topic_id}/entries`, { message }),
    }),
    canvasTool({
        name: "canvas_reply_to_discussion_entry",
        description: "Reply to an existing discussion entry as the authenticated user.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            topic_id: canvasIdSchema,
            entry_id: canvasIdSchema,
            message: z.string().min(1),
        }),
        request: ({ course_id, topic_id, entry_id, message }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/discussion_topics/${topic_id}/entries/${entry_id}/replies`, {
                message,
            }),
    }),

    // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    canvasTool({
        name: "canvas_create_discussion_topic",
        description: "Create a new discussion topic in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            title: z.string(),
            message: z.string(),
            discussion_type: z.enum(["side_comment", "threaded"]).optional(),
        }),
        request: ({ course_id, title, message, discussion_type }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/discussion_topics`, {
                title,
                message,
                discussion_type,
            }),
    }),
    canvasTool({
        name: "canvas_delete_discussion_topic",
        description: "Delete a discussion topic from a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            topic_id: canvasIdSchema,
        }),
        request: ({ course_id, topic_id }, canvas) =>
            canvas.delete(`/api/v1/courses/${course_id}/discussion_topics/${topic_id}`),
    }),
];
