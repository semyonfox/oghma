import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";

export const fileTools: ToolDef[] = [
    canvasTool({
        name: "canvas_list_course_files",
        description:
            "List files in a course. Optionally filter by search_term, content_types, or sort order.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            search_term: z.string().optional(),
            content_types: z.array(z.string()).optional(),
            sort: z.string().optional(),
        }),
        request: ({ course_id, search_term, content_types, sort }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/files`, {
                per_page: 100,
                search_term: search_term || undefined,
                content_types,
                sort: sort || undefined,
            }),
    }),
    canvasTool({
        name: "canvas_list_folders",
        description: "List all folders in a course.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
        }),
        request: ({ course_id }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/folders`, { per_page: 100 }),
    }),
    canvasTool({
        name: "canvas_list_folder_files",
        description: "List files inside a specific folder by folder ID.",
        inputSchema: z.object({
            folder_id: canvasIdSchema,
        }),
        request: ({ folder_id }, canvas) =>
            canvas.collectPaginated(`/api/v1/folders/${folder_id}/files`, { per_page: 100 }),
    }),
    canvasTool({
        name: "canvas_get_file",
        description:
            "Get metadata for a single file by ID. Optionally include user and usage_rights.",
        inputSchema: z.object({
            file_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        request: ({ file_id, include }, canvas) => canvas.get(`/api/v1/files/${file_id}`, { include }),
    }),
    canvasTool({
        name: "canvas_get_file_download_url",
        description:
            "Get the pre-authenticated download URL for a file. Returns the url field from the file metadata.",
        inputSchema: z.object({
            file_id: canvasIdSchema,
        }),
        request: async ({ file_id }, canvas) => {
            const file = await canvas.get<{ url?: unknown }>(`/api/v1/files/${file_id}`, {});
            return { url: typeof file.url === "string" ? file.url : null };
        },
    }),

    // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    canvasTool({
        name: "canvas_delete_file",
        description: "Delete a file by ID. Requires educator permissions.",
        inputSchema: z.object({
            file_id: canvasIdSchema,
        }),
        request: ({ file_id }, canvas) => canvas.delete(`/api/v1/files/${file_id}`),
    }),
];
