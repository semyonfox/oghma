import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";

export const messageTools: ToolDef[] = [
    canvasTool({
        name: "canvas_list_conversations",
        description:
            "List conversations (inbox) for the authenticated user. Optionally filter by scope (unread, starred, archived, sent) and filter[].",
        inputSchema: z.object({
            scope: z.enum(["unread", "starred", "archived", "sent"]).optional(),
            filter: z.array(z.string()).optional(),
            include: z.array(z.string()).optional(),
        }),
        request: ({ scope, filter, include }, canvas) =>
            canvas.collectPaginated("/api/v1/conversations", { per_page: 100, scope, filter, include }),
    }),
    canvasTool({
        name: "canvas_get_conversation",
        description: "Get full details for a single conversation by ID. Does not mark it as read.",
        inputSchema: z.object({
            conversation_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        // canvas marks a conversation read on GET by default, which would
        // make this read-only tool change inbox state
        request: ({ conversation_id, include }, canvas) =>
            canvas.get(`/api/v1/conversations/${conversation_id}`, { auto_mark_as_read: false, include }),
    }),
    canvasTool({
        name: "canvas_get_unread_count",
        description: "Get the number of unread conversations in the authenticated user's inbox.",
        inputSchema: z.object({}),
        request: (_args, canvas) => canvas.get("/api/v1/conversations/unread_count", {}),
    }),
    canvasTool({
        name: "canvas_mark_conversation_read",
        description:
            "Mark a conversation as read (or set another workflow_state). Safe self-state toggle only.",
        inputSchema: z.object({
            conversation_id: canvasIdSchema,
            workflow_state: z.enum(["read", "unread", "archived"]).optional(),
        }),
        request: ({ conversation_id, workflow_state }, canvas) =>
            canvas.put(`/api/v1/conversations/${conversation_id}`, {
                conversation: { workflow_state: workflow_state ?? "read" },
            }),
    }),

    canvasTool({
        name: "canvas_send_conversation",
        description:
            "Send a new Canvas inbox message to one or more recipients (user IDs or context codes like course_123_students where Canvas allows it).",
        inputSchema: z.object({
            recipients: z.array(z.string()),
            subject: z.string().optional(),
            body: z.string(),
            context_code: z.string().optional(),
        }),
        request: ({ recipients, body, subject, context_code }, canvas) =>
            canvas.post("/api/v1/conversations", {
                recipients,
                body,
                subject: subject || undefined,
                context_code: context_code || undefined,
            }),
    }),
    canvasTool({
        name: "canvas_reply_to_conversation",
        description: "Add a reply message to an existing conversation in the authenticated user's inbox.",
        inputSchema: z.object({
            conversation_id: canvasIdSchema,
            body: z.string(),
            recipients: z.array(z.string()).optional(),
        }),
        request: ({ conversation_id, body, recipients }, canvas) =>
            canvas.post(`/api/v1/conversations/${conversation_id}/add_message`, { body, recipients }),
    }),
    canvasTool({
        name: "canvas_delete_conversation",
        description: "Delete a conversation from the authenticated user's inbox. This cannot be undone.",
        inputSchema: z.object({
            conversation_id: canvasIdSchema,
        }),
        request: ({ conversation_id }, canvas) => canvas.delete(`/api/v1/conversations/${conversation_id}`),
    }),

    // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    canvasTool({
        name: "canvas_send_bulk_messages",
        description: "Send a message to multiple recipients at once. Requires educator permissions.",
        inputSchema: z.object({
            recipients: z.array(z.string()),
            subject: z.string().optional(),
            body: z.string(),
            context_code: z.string().optional(),
            bulk_message: z.boolean().optional(),
        }),
        request: ({ recipients, body, bulk_message, subject, context_code }, canvas) =>
            canvas.post("/api/v1/conversations", {
                recipients,
                body,
                bulk_message: bulk_message ?? true,
                subject: subject || undefined,
                context_code: context_code || undefined,
            }),
    }),
];
