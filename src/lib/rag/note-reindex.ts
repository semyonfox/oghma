import sql from "@/database/pgsql";
import logger from "@/lib/logger";
import { chunkText } from "@/lib/rag/chunking";
import { NoteChangedDuringIndexError, replaceNoteEmbeddings } from "@/lib/rag/indexing";
import { enqueueNoteReindexJob } from "@/lib/queue";
import { QdrantNotFoundError, setChunkVectorsSearchable } from "@/lib/qdrant";

interface NoteReindexRow {
  content: string;
  extracted_text: string | null;
  // kept as text so the µs precision survives the round trip into the UPDATE.
  // the parameter must also bind as text: a bare ::timestamptz makes postgres.js
  // serialise it through Date, which drops it to ms and the stamp never matches
  updated_at: string;
}

export type NoteReindexOutcome = "indexed" | "unchanged" | "missing" | "stale";

/**
 * Rebuild a note's search index from its current content. Runs on the worker
 * after a save; the saving request only enqueues it.
 *
 * The job carries no content, so it is safe to run late or more than once.
 * If the note changes while the embeddings are being built, the vector write
 * sees the new version and publishes nothing. The job re-queues itself rather
 * than leaving an index that describes an older body.
 */
export async function reindexNote(
  noteId: string,
  userId: string,
): Promise<NoteReindexOutcome> {
  const startedAt = performance.now();
  const outcome = await runReindex(noteId, userId);
  logger.info("note reindex", {
    noteId,
    outcome,
    ms: Math.round(performance.now() - startedAt),
  });
  return outcome;
}

async function runReindex(
  noteId: string,
  userId: string,
): Promise<NoteReindexOutcome> {
  const [note] = (await sql`
    SELECT content, extracted_text, updated_at::text AS updated_at
    FROM app.notes
    WHERE note_id = ${noteId}::uuid
      AND user_id = ${userId}::uuid
      AND deleted_at IS NULL
      AND is_folder = FALSE
  `) as NoteReindexRow[];
  if (!note) return "missing";

  // the search copy is the note body. a cleaner that drops tokens hides real
  // edits: digits, one-letter words, link targets, and generic types.
  const cleanedText = note.content;
  const unchanged = cleanedText === (note.extracted_text ?? "")
    && await showLiveNoteVectors(noteId, userId);

  if (!unchanged) {
    try {
      await replaceNoteEmbeddings(noteId, userId, chunkText(note.content), note.updated_at);
    } catch (error) {
      if (!(error instanceof NoteChangedDuringIndexError)) throw error;
      logger.info("note changed during reindex, requeueing", { noteId });
      await enqueueNoteReindexJob(noteId, userId);
      return "stale";
    }
  }

  const stamped = await sql`
    UPDATE app.notes
    SET extracted_text = ${cleanedText}, reindex_requested_at = NULL
    WHERE note_id = ${noteId}::uuid
      AND user_id = ${userId}::uuid
      AND deleted_at IS NULL
      AND updated_at = ${note.updated_at}::text::timestamptz
    RETURNING note_id
  `;
  if (stamped.length > 0) return unchanged ? "unchanged" : "indexed";

  logger.info("note changed during reindex, requeueing", { noteId });
  await enqueueNoteReindexJob(noteId, userId);
  return "stale";
}

// a Restore whose Qdrant write failed leaves the vectors hidden and this job
// queued. an unchanged body skips embedding, so show them again before the
// stamp clears the marker. missing vectors need a fresh embedding
async function showLiveNoteVectors(noteId: string, userId: string): Promise<boolean> {
  const chunks = await sql<{ id: string }[]>`
    SELECT id FROM app.chunks
    WHERE document_id = ${noteId}::uuid AND user_id = ${userId}::uuid
  `;
  if (chunks.length === 0) return true;
  try {
    await setChunkVectorsSearchable(chunks.map((chunk) => chunk.id), true);
    return true;
  } catch (error) {
    if (error instanceof QdrantNotFoundError) return false;
    throw error;
  }
}

// the row marker survives a failed queue publish and is cleared only by a matching job
export async function recoverNoteReindexes(): Promise<void> {
  // re-stamping the claimed rows spaces retries of a note that keeps failing
  // to one per window and lets newer requests reach the front.
  // the claim is a CTE so it runs once. as an IN subquery the planner can
  // rescan it per row, and each rescan skips rows this UPDATE already
  // changed, so LIMIT 100 stopped being a bound
  const notes = await sql<{ note_id: string; user_id: string }[]>`
    WITH claimed AS MATERIALIZED (
      SELECT note_id FROM app.notes
      WHERE reindex_requested_at < NOW() - INTERVAL '2 minutes'
        AND deleted_at IS NULL AND is_folder = FALSE
      ORDER BY reindex_requested_at
      LIMIT 100
      FOR UPDATE SKIP LOCKED
    )
    UPDATE app.notes note SET reindex_requested_at = NOW()
    FROM claimed WHERE note.note_id = claimed.note_id
    RETURNING note.note_id, note.user_id
  `;
  for (const note of notes) {
    try {
      await enqueueNoteReindexJob(note.note_id, note.user_id);
    } catch (error) {
      logger.error("note reindex recovery enqueue failed", { noteId: note.note_id, error });
    }
  }
}
