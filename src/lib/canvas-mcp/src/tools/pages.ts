import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";

export const pageTools: ToolDef[] = [
    canvasTool({
        name: "canvas_list_pages",
        description:
            "List pages for a course. Optionally sort by title/created_at/updated_at, filter by search_term, or filter by published state.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            sort: z.enum(["title", "created_at", "updated_at"]).optional(),
            search_term: z.string().optional(),
            published: z.boolean().optional(),
        }),
        request: ({ course_id, sort, search_term, published }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/pages`, {
                per_page: 100,
                sort,
                search_term: search_term || undefined,
                published,
            }),
    }),
    canvasTool({
        name: "canvas_get_page",
        description:
            "Get a single page by its URL slug. Returns the full page including HTML body content.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            page_url: z.string().min(1),
        }),
        request: ({ course_id, page_url }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/pages/${encodeURIComponent(page_url)}`, {}),
    }),
    canvasTool({
        name: "canvas_get_front_page",
        description: "Get the front page for a course.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
        }),
        request: ({ course_id }, canvas) => canvas.get(`/api/v1/courses/${course_id}/front_page`, {}),
    }),
    canvasTool({
        name: "canvas_list_page_revisions",
        description: "List revision history for a page identified by its URL slug.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            page_url: z.string().min(1),
        }),
        request: ({ course_id, page_url }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/pages/${encodeURIComponent(page_url)}/revisions`, {
                per_page: 100,
            }),
    }),
    canvasTool({
        name: "canvas_get_page_revision",
        description:
            "Get a specific revision of a page by revision ID. Pass summary=true to get a lightweight response without body HTML.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            page_url: z.string().min(1),
            revision_id: canvasIdSchema,
            summary: z.boolean().optional(),
        }),
        request: ({ course_id, page_url, revision_id, summary }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/pages/${encodeURIComponent(page_url)}/revisions/${revision_id}`, {
                summary,
            }),
    }),

    // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    canvasTool({
        name: "canvas_create_page",
        description: "Create a new page in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            title: z.string(),
            body: z.string().optional(),
            published: z.boolean().optional(),
            front_page: z.boolean().optional(),
        }),
        request: ({ course_id, title, body, published, front_page }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/pages`, {
                wiki_page: { title, body, published, front_page },
            }),
    }),
    canvasTool({
        name: "canvas_update_page",
        description: "Update an existing page. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            page_url: z.string().min(1),
            title: z.string().optional(),
            body: z.string().optional(),
            published: z.boolean().optional(),
            front_page: z.boolean().optional(),
        }),
        request: ({ course_id, page_url, title, body, published, front_page }, canvas) =>
            canvas.put(`/api/v1/courses/${course_id}/pages/${encodeURIComponent(page_url)}`, {
                wiki_page: { title, body, published, front_page },
            }),
    }),
    canvasTool({
        name: "canvas_delete_page",
        description: "Delete a page from a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            page_url: z.string().min(1),
        }),
        request: ({ course_id, page_url }, canvas) =>
            canvas.delete(`/api/v1/courses/${course_id}/pages/${encodeURIComponent(page_url)}`),
    }),
    canvasTool({
        name: "canvas_revert_page_revision",
        description: "Revert a page to a specific revision. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            page_url: z.string().min(1),
            revision_id: canvasIdSchema,
        }),
        request: ({ course_id, page_url, revision_id }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/pages/${encodeURIComponent(page_url)}/revisions/${revision_id}`),
    }),
];
