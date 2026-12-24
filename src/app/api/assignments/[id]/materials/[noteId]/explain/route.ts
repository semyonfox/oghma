import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import sql from "@/database/pgsql";
import { ApiError, withErrorHandler, type RouteParamsContext } from "@/lib/api-error";
import { explanationSchema } from "@/lib/canvas/assignment-file-explanation";
import { assertCanvasContentEnabled } from "@/lib/canvas/content-policy";
import { explainAssignmentFile, readAssignmentPdf } from "@/lib/canvas/explain-assignment-file";
import { loadMaterials } from "@/lib/canvas/load-assignment-materials";
import { checkRateLimit } from "@/lib/rate-limiter";

export const POST = withErrorHandler(async (_request, context: RouteParamsContext<{ id: string; noteId: string }>) => {
  assertCanvasContentEnabled();
  const { noteId } = await context.params;
  const { userId, pdfKeys } = await loadMaterials(context);
  const key = pdfKeys.get(noteId);
  if (!key) throw new ApiError(404, "Imported PDF not found");

  const buffer = await readAssignmentPdf(key);
  const hash = createHash("sha256").update(buffer).digest("hex");
  const [cached] = await sql<{ explanation: unknown }[]>`
    SELECT explanation FROM app.assignment_file_explanations
    WHERE user_id = ${userId}::uuid AND note_id = ${noteId}::uuid AND source_sha256 = ${hash}
  `;
  if (cached) {
    const parsed = explanationSchema.safeParse(cached.explanation);
    if (!parsed.success) throw new ApiError(500, "Could not read the saved explanation.");
    return NextResponse.json(parsed.data);
  }

  const limited = await checkRateLimit("assignment-file-explain", userId);
  if (limited) return limited;
  const explanation = await explainAssignmentFile(userId, buffer);
  const [saved] = await sql<{ note_id: string }[]>`
    INSERT INTO app.assignment_file_explanations (user_id, note_id, source_sha256, explanation)
    SELECT user_id, note_id, ${hash}, ${sql.json(explanation)}
    FROM app.notes
    WHERE user_id = ${userId}::uuid AND note_id = ${noteId}::uuid
      AND s3_key = ${key} AND deleted_at IS NULL
    ON CONFLICT (user_id, note_id) DO UPDATE SET
      source_sha256 = EXCLUDED.source_sha256, explanation = EXCLUDED.explanation
    RETURNING note_id
  `.catch(() => {
    throw new ApiError(500, "Could not save this explanation. Try again.");
  });
  if (!saved) throw new ApiError(409, "Note changed. Try again.");
  return NextResponse.json(explanation);
});
