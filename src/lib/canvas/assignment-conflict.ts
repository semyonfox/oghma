import { z } from "zod";

export const CANVAS_ASSIGNMENT_INSTANCE_CONFLICT =
  "Reconnect to the Canvas instance this assignment came from, or sync assignments again.";

const conflictSchema = z.object({ error: z.literal(CANVAS_ASSIGNMENT_INSTANCE_CONFLICT) });

export async function readCanvasAssignmentInstanceConflict(response: Response) {
  if (response.status !== 409) return null;
  const result = conflictSchema.safeParse(await response.json());
  return result.success ? result.data.error : null;
}
