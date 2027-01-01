import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";

export const calendarTools: ToolDef[] = [
    canvasTool({
        name: "canvas_list_calendar_events",
        description:
            "List calendar events for the authenticated user. Filter by context_codes (e.g. course_123), date range, and type (event or assignment).",
        inputSchema: z.object({
            context_codes: z.array(z.string()).optional(),
            start_date: z.string().optional(),
            end_date: z.string().optional(),
            type: z.enum(["event", "assignment"]).optional(),
        }),
        request: ({ context_codes, start_date, end_date, type }, canvas) =>
            canvas.collectPaginated("/api/v1/calendar_events", {
                per_page: 100,
                context_codes,
                start_date: start_date || undefined,
                end_date: end_date || undefined,
                type,
            }),
    }),
    canvasTool({
        name: "canvas_list_upcoming_events",
        description:
            "List the authenticated user's upcoming items (next ~14 days). Canvas returns assignments with due dates AND calendar events in one merged list. Optional client-side filters: type (assignment|event), days (truncate to next N days), limit (cap result count). Use this for 'what's due', 'what's coming up', 'this week' questions.",
        inputSchema: z.object({
            type: z.enum(["assignment", "event"]).optional(),
            days: z.number().int().positive().optional(),
            limit: z.number().int().positive().optional(),
        }),
        request: async ({ type, days, limit }, canvas) => {
            const events = await canvas.get<unknown>("/api/v1/users/self/upcoming_events");
            if (!Array.isArray(events)) return events;
            const cutoff = days === undefined ? Infinity : Date.now() + days * 86_400_000;
            return events
                .filter((e): e is Record<string, unknown> => typeof e === "object" && e !== null)
                .filter((e) => {
                    if (type && e["type"] !== type) return false;
                    const when = e["end_at"] ?? e["start_at"] ?? e["due_at"];
                    // an item without a readable date stays in the list
                    return typeof when !== "string" || !(Date.parse(when) > cutoff);
                })
                .slice(0, limit);
        },
    }),
    canvasTool({
        name: "canvas_list_planner_items",
        description:
            "List planner items for the authenticated student. Optionally filter by date range or context_codes (e.g. course_123).",
        inputSchema: z.object({
            start_date: z.string().optional(),
            end_date: z.string().optional(),
            context_codes: z.array(z.string()).optional(),
        }),
        request: ({ start_date, end_date, context_codes }, canvas) =>
            canvas.collectPaginated("/api/v1/planner/items", {
                per_page: 100,
                start_date: start_date || undefined,
                end_date: end_date || undefined,
                context_codes,
            }),
    }),
    canvasTool({
        name: "canvas_list_todo_items",
        description:
            "List todo items for the authenticated user (assignments to submit, items to review, etc.).",
        inputSchema: z.object({}),
        request: (_args, canvas) => canvas.get("/api/v1/users/self/todo", {}),
    }),

    canvasTool({
        name: "canvas_create_calendar_event",
        description:
            "Create a calendar event. Use context_code user_<id> for a personal event; course or group contexts need Canvas permission there.",
        inputSchema: z.object({
            context_code: z.string(),
            title: z.string(),
            start_at: z.string().optional(),
            end_at: z.string().optional(),
            description: z.string().optional(),
            location_name: z.string().optional(),
        }),
        request: ({ context_code, title, start_at, end_at, description, location_name }, canvas) =>
            canvas.post("/api/v1/calendar_events", {
                calendar_event: {
                    context_code,
                    title,
                    start_at: start_at || undefined,
                    end_at: end_at || undefined,
                    description: description || undefined,
                    location_name: location_name || undefined,
                },
            }),
    }),
    canvasTool({
        name: "canvas_update_calendar_event",
        description: "Update a calendar event the authenticated user can edit.",
        inputSchema: z.object({
            event_id: canvasIdSchema,
            title: z.string().optional(),
            start_at: z.string().optional(),
            end_at: z.string().optional(),
            description: z.string().optional(),
        }),
        request: ({ event_id, title, start_at, end_at, description }, canvas) =>
            canvas.put(`/api/v1/calendar_events/${event_id}`, {
                calendar_event: {
                    title: title || undefined,
                    start_at: start_at || undefined,
                    end_at: end_at || undefined,
                    description: description || undefined,
                },
            }),
    }),
    canvasTool({
        name: "canvas_delete_calendar_event",
        description: "Delete a calendar event the authenticated user can edit.",
        inputSchema: z.object({
            event_id: canvasIdSchema,
            cancel_reason: z.string().optional(),
        }),
        request: ({ event_id, cancel_reason }, canvas) =>
            canvas.delete(
                `/api/v1/calendar_events/${event_id}`,
                cancel_reason !== undefined ? { cancel_reason } : undefined,
            ),
    }),
    canvasTool({
        name: "canvas_create_planner_note",
        description: "Create a personal planner note (to-do) for the authenticated user, optionally linked to a course.",
        inputSchema: z.object({
            title: z.string(),
            details: z.string().optional(),
            todo_date: z.string().optional(),
            course_id: canvasIdSchema.optional(),
        }),
        request: ({ title, details, todo_date, course_id }, canvas) =>
            canvas.post("/api/v1/planner_notes", {
                title,
                details: details || undefined,
                todo_date: todo_date || undefined,
                course_id,
            }),
    }),
    canvasTool({
        name: "canvas_update_planner_note",
        description: "Update one of the authenticated user's planner notes.",
        inputSchema: z.object({
            note_id: canvasIdSchema,
            title: z.string().optional(),
            details: z.string().optional(),
            todo_date: z.string().optional(),
        }),
        request: ({ note_id, title, details, todo_date }, canvas) =>
            canvas.put(`/api/v1/planner_notes/${note_id}`, {
                title: title || undefined,
                details: details || undefined,
                todo_date: todo_date || undefined,
            }),
    }),
    canvasTool({
        name: "canvas_delete_planner_note",
        description: "Delete one of the authenticated user's planner notes.",
        inputSchema: z.object({
            note_id: canvasIdSchema,
        }),
        request: ({ note_id }, canvas) => canvas.delete(`/api/v1/planner_notes/${note_id}`),
    }),
    canvasTool({
        name: "canvas_mark_planner_item_complete",
        description: "Mark one of the authenticated user's planner override items complete or incomplete.",
        inputSchema: z.object({
            override_id: canvasIdSchema,
            marked_complete: z.boolean(),
        }),
        request: ({ override_id, marked_complete }, canvas) =>
            canvas.put(`/api/v1/planner/overrides/${override_id}`, { marked_complete }),
    }),
];
