import sql from "@/database/pgsql";
import logger from "@/lib/logger";
import { setChunkVectorsSearchable } from "@/lib/qdrant";

export async function updateVectorVisibility(
  userId: string,
  noteIds: string[],
  searchable: boolean,
): Promise<void> {
  if (noteIds.length === 0) return;

  const chunks = (await sql`
    SELECT id FROM app.chunks
    WHERE user_id = ${userId}::uuid AND document_id = ANY(${noteIds}::uuid[])
  `) as Array<{ id: string }>;
  const chunkIds = chunks.map((row) => row.id);
  if (chunkIds.length === 0) return;

  await setChunkVectorsSearchable(chunkIds, searchable).catch(async (error) => {
    // SQL stays authoritative. A failed restore leaves vectors hidden, so the
    // note is queued for reindex instead of looking searchable.
    logger.warn("note Trash vector visibility update failed", {
      searchable,
      noteCount: noteIds.length,
      chunkCount: chunkIds.length,
      error,
    });
    if (!searchable) return;
    await sql`
      UPDATE app.notes
      SET reindex_requested_at = COALESCE(reindex_requested_at, NOW())
      WHERE user_id = ${userId}::uuid
        AND note_id = ANY(${noteIds}::uuid[])
        AND deleted_at IS NULL
    `.catch((markError) => {
      logger.warn("restored note reindex mark failed", { error: markError });
    });
  });
}
