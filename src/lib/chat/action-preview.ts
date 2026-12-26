import { z } from "zod";

export const actionPreviewSchema = z.object({
  title: z.string(),
  confirm: z.string(),
  done: z.string(),
  danger: z.boolean().optional(),
  body: z.string().optional(),
  fingerprint: z.string().optional(),
  href: z.string().startsWith("/").optional(),
  groups: z.array(
    z.object({
      label: z.string().optional(),
      items: z.array(
        z.object({
          text: z.string(),
          detail: z.string().optional(),
          start: z.string().optional(),
          end: z.string().optional(),
        }),
      ),
    }),
  ),
});

export type ActionPreview = z.infer<typeof actionPreviewSchema>;
