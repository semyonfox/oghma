import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";

export const moduleTools: ToolDef[] = [
    canvasTool({
        name: "canvas_list_modules",
        description:
            "List modules for a course. Optionally include items and content_details via include[].",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
            search_term: z.string().optional(),
        }),
        request: ({ course_id, include, search_term }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/modules`, {
                per_page: 100,
                include,
                search_term: search_term || undefined,
            }),
    }),
    canvasTool({
        name: "canvas_get_module",
        description: "Get details for a single module by course and module ID.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            module_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        request: ({ course_id, module_id, include }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/modules/${module_id}`, { include }),
    }),
    canvasTool({
        name: "canvas_list_module_items",
        description:
            "List items within a module. Optionally include content_details via include[].",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            module_id: canvasIdSchema,
            include: z.array(z.string()).optional(),
        }),
        request: ({ course_id, module_id, include }, canvas) =>
            canvas.collectPaginated(`/api/v1/courses/${course_id}/modules/${module_id}/items`, {
                per_page: 100,
                include,
            }),
    }),
    canvasTool({
        name: "canvas_get_module_item",
        description: "Get a single module item by course, module, and item ID.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            module_id: canvasIdSchema,
            item_id: canvasIdSchema,
        }),
        request: ({ course_id, module_id, item_id }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/modules/${module_id}/items/${item_id}`, {}),
    }),
    canvasTool({
        name: "canvas_get_module_item_sequence",
        description:
            "Get the module item sequence (next/prev navigation) for a given asset in a course.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            asset_type: z.string(),
            asset_id: canvasIdSchema,
        }),
        request: ({ course_id, asset_type, asset_id }, canvas) =>
            canvas.get(`/api/v1/courses/${course_id}/module_item_sequence`, { asset_type, asset_id }),
    }),
    canvasTool({
        name: "canvas_mark_module_item_read",
        description:
            "Mark a module item as read for the authenticated student. Safe progress side-effect only.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            module_id: canvasIdSchema,
            item_id: canvasIdSchema,
        }),
        request: ({ course_id, module_id, item_id }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/modules/${module_id}/items/${item_id}/mark_read`),
    }),
    canvasTool({
        name: "canvas_mark_module_item_done",
        description:
            "Mark a module item as done for the authenticated student. Safe progress side-effect only.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            module_id: canvasIdSchema,
            item_id: canvasIdSchema,
        }),
        request: ({ course_id, module_id, item_id }, canvas) =>
            canvas.put(`/api/v1/courses/${course_id}/modules/${module_id}/items/${item_id}/done`),
    }),

    // educator tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    canvasTool({
        name: "canvas_create_module",
        description: "Create a new module in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            name: z.string(),
            position: z.number().int().positive().optional(),
            unlock_at: z.string().optional(),
        }),
        request: ({ course_id, name, position, unlock_at }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/modules`, { module: { name, position, unlock_at } }),
    }),
    canvasTool({
        name: "canvas_update_module",
        description: "Update a module in a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            module_id: canvasIdSchema,
            name: z.string().optional(),
            position: z.number().int().positive().optional(),
            published: z.boolean().optional(),
        }),
        request: ({ course_id, module_id, name, position, published }, canvas) =>
            canvas.put(`/api/v1/courses/${course_id}/modules/${module_id}`, {
                module: { name, position, published },
            }),
    }),
    canvasTool({
        name: "canvas_delete_module",
        description: "Delete a module from a course. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            module_id: canvasIdSchema,
        }),
        request: ({ course_id, module_id }, canvas) =>
            canvas.delete(`/api/v1/courses/${course_id}/modules/${module_id}`),
    }),
    canvasTool({
        name: "canvas_add_module_item",
        description: "Add an item to a module. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            module_id: canvasIdSchema,
            type: z.string(),
            content_id: canvasIdSchema.optional(),
            title: z.string().optional(),
            position: z.number().int().positive().optional(),
        }),
        request: ({ course_id, module_id, type, content_id, title, position }, canvas) =>
            canvas.post(`/api/v1/courses/${course_id}/modules/${module_id}/items`, {
                module_item: { type, content_id, title, position },
            }),
    }),
    canvasTool({
        name: "canvas_update_module_item",
        description: "Update a module item. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            module_id: canvasIdSchema,
            item_id: canvasIdSchema,
            title: z.string().optional(),
            position: z.number().int().positive().optional(),
            published: z.boolean().optional(),
        }),
        request: ({ course_id, module_id, item_id, title, position, published }, canvas) =>
            canvas.put(`/api/v1/courses/${course_id}/modules/${module_id}/items/${item_id}`, {
                module_item: { title, position, published },
            }),
    }),
    canvasTool({
        name: "canvas_delete_module_item",
        description: "Delete an item from a module. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            module_id: canvasIdSchema,
            item_id: canvasIdSchema,
        }),
        request: ({ course_id, module_id, item_id }, canvas) =>
            canvas.delete(`/api/v1/courses/${course_id}/modules/${module_id}/items/${item_id}`),
    }),
    canvasTool({
        name: "canvas_toggle_module_publish",
        description: "Publish or unpublish a module. Requires educator permissions.",
        inputSchema: z.object({
            course_id: canvasIdSchema,
            module_id: canvasIdSchema,
            published: z.boolean(),
        }),
        request: ({ course_id, module_id, published }, canvas) =>
            canvas.put(`/api/v1/courses/${course_id}/modules/${module_id}`, { module: { published } }),
    }),
];
