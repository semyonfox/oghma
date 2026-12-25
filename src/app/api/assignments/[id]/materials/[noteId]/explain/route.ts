import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import sql from "@/database/pgsql";
import { ApiError, withErrorHandler, type RouteParamsContext } from "@/lib/api-error";
import { explanationSchema } from "@/lib/canvas/assignment-file-explanation";
import { assertCanvasContentEnabled } from "@/lib/canvas/content-policy";
import { explainAssignmentFile, readAssignmentPdf } from "@/lib/canvas/explain-assignment-file";
import { loadCanvasAssignment } from "@/lib/canvas/load-assignment";
import { loadMaterials } from "@/lib/canvas/load-assignment-materials";
import { checkRateLimit } from "@/lib/rate-limiter";

export const POST = withErrorHandler(async (_request, context: RouteParamsContext<{ id: string; noteId: string }>) => {
  assertCanvasContentEnabled();
  const { noteId } = await context.params;
  const { userId, pdfKeys } = await loadMaterials(await loadCanvasAssignment(context));
  const key = pdfKeys.get(noteId);
  if (!key) throw new ApiError(404, "Imported PDF not found");

  const buffer = await readAssignmentPdf(key);
  const hash = createHash("sha256").update(buffer).digest("hex");
  const [claim] = await sql<{ claim_token: string }[]>`
    INSERT INTO app.assignment_file_explanations AS stored
      (user_id, note_id, source_sha256, claim_token, claim_expires_at)
    SELECT user_id, note_id, ${hash}, gen_random_uuid(), NOW() + INTERVAL '15 minutes'
    FROM app.notes
    WHERE user_id = ${userId}::uuid AND note_id = ${noteId}::uuid
      AND s3_key = ${key} AND deleted_at IS NULL
    ON CONFLICT (user_id, note_id) DO UPDATE SET
      source_sha256 = EXCLUDED.source_sha256, explanation = NULL,
      claim_token = EXCLUDED.claim_token, claim_expires_at = EXCLUDED.claim_expires_at
    WHERE stored.source_sha256 <> EXCLUDED.source_sha256 OR stored.claim_expires_at <= NOW()
    RETURNING claim_token
  `;
  if (!claim) {
    const [cached] = await sql<{ explanation: unknown }[]>`
      SELECT stored.explanation FROM app.assignment_file_explanations stored
      JOIN app.notes n USING (user_id, note_id)
      WHERE stored.user_id = ${userId}::uuid AND stored.note_id = ${noteId}::uuid
        AND stored.source_sha256 = ${hash} AND n.s3_key = ${key} AND n.deleted_at IS NULL
    `;
    if (!cached) throw new ApiError(409, "Note changed. Try again.");
    if (cached.explanation === null) throw new ApiError(409, "An explanation is already in progress. Try again shortly.");
    const parsed = explanationSchema.safeParse(cached.explanation);
    if (!parsed.success) throw new ApiError(500, "Could not read the saved explanation.");
    return NextResponse.json(parsed.data);
  }

  let saved = false;
  try {
    const limited = await checkRateLimit("assignment-file-explain", userId);
    if (limited) return limited;
    const explanation = await explainAssignmentFile(userId, buffer);
    const [row] = await sql<{ note_id: string }[]>`
      UPDATE app.assignment_file_explanations stored
      SET explanation = ${sql.json(explanation)}, claim_token = NULL, claim_expires_at = NULL
      FROM app.notes n
      WHERE stored.user_id = ${userId}::uuid AND stored.note_id = ${noteId}::uuid
        AND stored.claim_token = ${claim.claim_token}::uuid
        AND n.user_id = stored.user_id AND n.note_id = stored.note_id
        AND n.s3_key = ${key} AND n.deleted_at IS NULL
      RETURNING stored.note_id
    `.catch(() => {
      throw new ApiError(500, "Could not save this explanation. Try again.");
    });
    if (!row) throw new ApiError(409, "Note changed. Try again.");
    saved = true;
    return NextResponse.json(explanation);
  } finally {
    if (!saved) {
      await sql`
        DELETE FROM app.assignment_file_explanations
        WHERE user_id = ${userId}::uuid AND note_id = ${noteId}::uuid AND claim_token = ${claim.claim_token}::uuid
      `;
    }
  }
});
