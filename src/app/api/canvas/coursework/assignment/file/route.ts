import { z } from "zod";
import { ApiError, withErrorHandler } from "@/lib/api-error";
import { canvasIdSchema } from "@/lib/canvas-mcp/src/tools/canvas-id";
import { openAssignmentFile } from "@/lib/canvas/assignment-file";
import { loadCourseworkAssignment } from "@/lib/canvas/load-assignment";
import { checkRateLimit } from "@/lib/rate-limiter";

const query = z.object({
  fileId: canvasIdSchema,
  attempt: z.coerce.number().int().positive().nullable(),
  download: z.literal("1").nullable(),
});

export const GET = withErrorHandler(async (request) => {
  const params = new URL(request.url).searchParams;
  const file = query.safeParse({
    fileId: params.get("fileId"),
    attempt: params.get("attempt"),
    download: params.get("download"),
  });
  if (!file.success) throw new ApiError(400, "Invalid Canvas file");
  const loaded = await loadCourseworkAssignment(request);
  const limited = await checkRateLimit("assignment-file", loaded.userId);
  if (limited) return limited;
  return openAssignmentFile(loaded, { ...file.data, download: file.data.download !== null });
});
