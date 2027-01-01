import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";

const listAnnouncementsSchema = z.object({
  context_codes: z.array(z.string()),
  start_date: z.string().optional(),
  end_date: z.string().optional(),
  active_only: z.boolean().optional(),
});

export const announcementTools: ToolDef[] = [
  canvasTool({
    name: "canvas_list_announcements",
    description:
      "List announcements across one or more courses. context_codes is required (e.g. ['course_123']). Optionally filter by date range or active_only.",
    inputSchema: listAnnouncementsSchema,
    request: ({ context_codes, start_date, end_date, active_only }, canvas) =>
      canvas.collectPaginated("/api/v1/announcements", {
        per_page: 100,
        context_codes,
        start_date: start_date || undefined,
        end_date: end_date || undefined,
        active_only,
      }),
  }),
  canvasTool({
    name: "canvas_list_course_announcements",
    description:
      "List announcements for a specific course (backed by discussion_topics?only_announcements=true). Paginated.",
    inputSchema: z.object({
      course_id: canvasIdSchema,
    }),
    request: ({ course_id }, canvas) =>
      canvas.collectPaginated(`/api/v1/courses/${course_id}/discussion_topics`, {
        per_page: 100,
        only_announcements: true,
      }),
  }),
  canvasTool({
    name: "canvas_get_announcement",
    description:
      "Get a single announcement by its discussion topic ID within a course. Announcements are discussion topics with is_announcement=true.",
    inputSchema: z.object({
      course_id: canvasIdSchema,
      announcement_id: canvasIdSchema,
    }),
    request: ({ course_id, announcement_id }, canvas) =>
      canvas.get(`/api/v1/courses/${course_id}/discussion_topics/${announcement_id}`, {}),
  }),
  canvasTool({
    name: "canvas_list_account_notifications",
    description:
      "List institution-wide account notifications (global banners) for the authenticated user.",
    inputSchema: z.object({}),
    request: (_args, canvas) => canvas.get("/api/v1/accounts/self/account_notifications", {}),
  }),

  // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
  canvasTool({
    name: "canvas_create_announcement",
    description:
      "Create an announcement in a course. Requires educator permissions.",
    inputSchema: z.object({
      course_id: canvasIdSchema,
      title: z.string(),
      message: z.string(),
      delayed_post_at: z.string().optional(),
    }),
    request: ({ course_id, title, message, delayed_post_at }, canvas) =>
      canvas.post(`/api/v1/courses/${course_id}/discussion_topics`, {
        is_announcement: true,
        title,
        message,
        delayed_post_at: delayed_post_at || undefined,
      }),
  }),
  canvasTool({
    name: "canvas_delete_announcement",
    description:
      "Delete an announcement from a course. Requires educator permissions.",
    inputSchema: z.object({
      course_id: canvasIdSchema,
      announcement_id: canvasIdSchema,
    }),
    request: ({ course_id, announcement_id }, canvas) =>
      canvas.delete(`/api/v1/courses/${course_id}/discussion_topics/${announcement_id}`),
  }),
  canvasTool({
    name: "canvas_bulk_delete_announcements",
    description:
      "Delete multiple announcements from a course. Requires educator permissions.",
    inputSchema: z.object({
      course_id: canvasIdSchema,
      announcement_ids: z.array(canvasIdSchema),
    }),
    request: ({ course_id, announcement_ids }, canvas) =>
      Promise.all(
        announcement_ids.map((id) => canvas.delete(`/api/v1/courses/${course_id}/discussion_topics/${id}`)),
      ),
  }),
];
