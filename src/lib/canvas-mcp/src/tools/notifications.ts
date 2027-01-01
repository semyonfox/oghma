import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";

// note: canvas_list_account_notifications is already defined in announcements.ts —
// skipped here to avoid duplicate tool name registration.

export const notificationTools: ToolDef[] = [
    canvasTool({
        name: "canvas_list_activity_stream",
        description:
            "List the activity stream for the authenticated user. Consolidates announcements, discussions, submissions, and conversations. Optionally restrict to active courses only.",
        inputSchema: z.object({
            only_active_courses: z.boolean().optional(),
        }),
        request: ({ only_active_courses }, canvas) =>
            canvas.collectPaginated("/api/v1/users/self/activity_stream", {
                per_page: 100,
                only_active_courses,
            }),
    }),
    canvasTool({
        name: "canvas_get_activity_stream_summary",
        description:
            "Get a summary of the current user's activity stream, grouped by type with unread counts.",
        inputSchema: z.object({}),
        request: (_args, canvas) => canvas.get("/api/v1/users/self/activity_stream/summary", {}),
    }),
    canvasTool({
        name: "canvas_list_communication_channels",
        description:
            "List communication channels (email, push, SMS) for the authenticated user. Useful for interpreting notification delivery preferences.",
        inputSchema: z.object({}),
        request: (_args, canvas) => canvas.get("/api/v1/users/self/communication_channels", {}),
    }),

    canvasTool({
        name: "canvas_dismiss_account_notification",
        description: "Dismiss an institution-wide notification banner for the authenticated user.",
        inputSchema: z.object({
            notification_id: canvasIdSchema,
        }),
        request: ({ notification_id }, canvas) =>
            canvas.delete(`/api/v1/accounts/self/account_notifications/${notification_id}`),
    }),
    canvasTool({
        name: "canvas_update_notification_preference",
        description:
            "Update how often the authenticated user is notified about one notification category on one of their communication channels.",
        inputSchema: z.object({
            channel_id: canvasIdSchema,
            notification: z.string(),
            frequency: z.enum(["immediately", "daily", "weekly", "never"]),
        }),
        request: ({ channel_id, notification, frequency }, canvas) =>
            canvas.put(
                `/api/v1/users/self/communication_channels/${channel_id}/notification_preferences/${encodeURIComponent(notification)}`,
                { notification_preferences: { frequency } },
            ),
    }),
];
