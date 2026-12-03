import { z } from "zod";

export const canvasImportEstimateSchema = z.object({
  courses: z.array(z.object({
    id: z.string(),
    name: z.string(),
    files: z.number().int().nonnegative(),
    modules: z.number().int().nonnegative(),
    pages: z.number().int().nonnegative().nullable(),
  })),
  incomplete: z.boolean(),
  files: z.number().int().nonnegative(),
  fileLimit: z.number().int().positive(),
  requiresApproval: z.boolean(),
});

export type CanvasImportEstimate = z.infer<typeof canvasImportEstimateSchema>;
