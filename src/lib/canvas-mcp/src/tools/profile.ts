import { z } from "zod";
import { canvasIdSchema } from "./canvas-id.ts";
import type { ToolDef } from "./types.ts";
import { canvasTool } from "./types.ts";

export const profileTools: ToolDef[] = [
    canvasTool({
        name: "canvas_get_my_profile",
        description: "Get the profile of the authenticated user.",
        inputSchema: z.object({}),
        request: (_args, canvas) => canvas.get("/api/v1/users/self/profile", {}),
    }),
    canvasTool({
        name: "canvas_get_user_profile",
        description:
            "Get the profile of a user by ID. Students can fetch visible profiles of users in shared courses.",
        inputSchema: z.object({
            user_id: canvasIdSchema,
        }),
        request: ({ user_id }, canvas) => canvas.get(`/api/v1/users/${user_id}/profile`, {}),
    }),
    canvasTool({
        name: "canvas_get_my_settings",
        description: "Get the settings for the authenticated user.",
        inputSchema: z.object({}),
        request: (_args, canvas) => canvas.get("/api/v1/users/self/settings", {}),
    }),

    canvasTool({
        name: "canvas_update_user_profile",
        description: "Update a user's name, short name or bio. Students can usually only edit their own profile, if the institution allows it.",
        inputSchema: z.object({
            user_id: canvasIdSchema,
            name: z.string().optional(),
            short_name: z.string().optional(),
            bio: z.string().optional(),
        }),
        request: ({ user_id, ...fields }, canvas) => canvas.put(`/api/v1/users/${user_id}`, { user: fields }),
    }),
    canvasTool({
        name: "canvas_update_my_settings",
        description: "Update display settings for the authenticated user.",
        inputSchema: z.object({
            manual_mark_as_read: z.boolean().optional(),
            collapse_global_nav: z.boolean().optional(),
        }),
        request: (args, canvas) => canvas.put("/api/v1/users/self/settings", args),
    }),
    // admin tools. the hosted profile disables these in src/lib/canvas/mcp.ts
    canvasTool({
        name: "canvas_create_user",
        description: "Create a new user in an account. Requires admin permissions.",
        inputSchema: z.object({
            account_id: canvasIdSchema,
            name: z.string(),
            login_id: z.string(),
        }),
        request: ({ account_id, name, login_id }, canvas) =>
            canvas.post(`/api/v1/accounts/${account_id}/users`, {
                user: { name },
                pseudonym: { unique_id: login_id },
            }),
    }),
];
