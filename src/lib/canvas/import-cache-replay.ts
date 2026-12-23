import type postgres from "postgres";
import sql, { afterDatabaseCommit, afterDatabaseRollback } from "@/database/pgsql";
import {
  deleteChunkVectors,
  getChunkVectors,
  setChunkVectorsSearchable,
  upsertChunkVectors,
} from "@/lib/qdrant";
import { lockUserTree } from "@/lib/notes/storage/lock-user-tree";
import { generateUUID } from "@/lib/utils/uuid";

interface CacheChunkRow {
  id: string;
  text: string;
  ordinal: number;
}

interface PreparedCacheReplay {
  oldChunkIds: string[];
  cached: CacheChunkRow[];
  inserted: Array<{ id: string }>;
}

/**
 * Replay one ready cache entry into an active owned note. Database state is
 * atomic; Qdrant is reconciled after commit and fenced against permanent
 * deletion because it cannot participate in the PostgreSQL transaction.
 */
export async function cloneImportedPdfCacheToNote(params: {
  cacheId: string;
  noteId: string;
  userId: string;
  onlyIfEmpty?: boolean;
  extractedFromNoteId?: string;
}): Promise<number> {
  const [cache] = await sql<{
    extracted_markdown: string | null;
    extracted_text: string | null;
    extraction_coverage: Record<string, unknown> | null;
  }[]>`
    SELECT extracted_markdown, extracted_text, extraction_coverage
    FROM app.imported_file_cache WHERE id = ${params.cacheId}::uuid
      AND status = 'ready' AND replayable = TRUE LIMIT 1
  `;
  if (!cache) return 0;
  const replayMarkdown = String(cache.extracted_markdown ?? "").replace(
    /\/api\/notes\/[0-9a-f-]{36}\/assets\?name=/gi,
    `/api/notes/${params.noteId}/assets?name=`,
  );
  const prepared = await sql.begin<PreparedCacheReplay | null>(
    async (tx: postgres.TransactionSql) => {
    // share the Trash lock so replay cannot write SQL chunks after Trash
    await lockUserTree(tx, params.userId);
    const [note] = await tx`
      SELECT content
      FROM app.notes
      WHERE note_id = ${params.noteId}::uuid
        AND user_id = ${params.userId}::uuid
        AND deleted_at IS NULL
      FOR UPDATE
    `;
    if (!note) return null;

    if (params.extractedFromNoteId) {
      const paired = await tx`
        UPDATE app.notes companion
        SET extracted_from_note_id = original.note_id, updated_at = NOW()
        FROM app.notes original
        WHERE companion.note_id = ${params.noteId}::uuid
          AND companion.user_id = ${params.userId}::uuid
          AND companion.deleted_at IS NULL
          AND companion.is_folder = FALSE
          AND companion.is_import_cache_source = FALSE
          AND original.note_id = ${params.extractedFromNoteId}::uuid
          AND original.user_id = companion.user_id
          AND original.note_id <> companion.note_id
          AND original.deleted_at IS NULL
          AND original.is_folder = FALSE
          AND original.is_import_cache_source = FALSE
          AND original.s3_key IS NOT NULL
          AND EXISTS (SELECT 1 FROM app.tree_items tree
            WHERE tree.note_id = companion.note_id AND tree.user_id = companion.user_id)
          AND EXISTS (SELECT 1 FROM app.tree_items tree
            WHERE tree.note_id = original.note_id AND tree.user_id = original.user_id)
        RETURNING companion.note_id
      `;
      if (!paired.length) throw new Error("Cache replay requires an active owned source file and Markdown companion");
    }

    // A cache replay creates a fresh user reference. Clear a pending retention
    // schedule before cloning derived state so a daily collector cannot treat
    // this cache as an orphan between the attachment steps.
    await tx`
      UPDATE app.imported_file_cache
      SET orphaned_at = NULL, purge_after = NULL, updated_at = NOW()
      WHERE id = ${params.cacheId}::uuid
    `;
    if (params.onlyIfEmpty && note.content?.trim()) {
      return { oldChunkIds: [], cached: [] as CacheChunkRow[], inserted: [] as Array<{ id: string }> };
    }

    const cached = (await tx`
      SELECT id, text, ordinal FROM app.imported_file_cache_chunks
      WHERE cache_id = ${params.cacheId}::uuid ORDER BY ordinal
    `) as CacheChunkRow[];
    const old = (await tx`
      SELECT id FROM app.chunks WHERE document_id = ${params.noteId}::uuid
        AND user_id = ${params.userId}::uuid
    `) as Array<{ id: string }>;
    await tx`
      DELETE FROM app.chunks
      WHERE document_id = ${params.noteId}::uuid
        AND user_id = ${params.userId}::uuid
    `;
    await tx`
      UPDATE app.notes SET content = ${replayMarkdown},
        extracted_text = ${cache.extracted_text ?? null},
        extraction_coverage = ${cache.extraction_coverage == null ? null : JSON.stringify(cache.extraction_coverage)}::text::jsonb,
        imported_file_cache_id = ${params.cacheId}::uuid, updated_at = NOW()
      WHERE note_id = ${params.noteId}::uuid
        AND user_id = ${params.userId}::uuid
        AND deleted_at IS NULL
    `;
    // Ids are minted here. RETURNING order is not the UNNEST order, and a
    // swapped vector would cite the wrong passage of this note.
    const chunkIds = cached.map(() => generateUUID());
    if (chunkIds.length > 0) {
      await tx`
        INSERT INTO app.chunks (id, document_id, user_id, text)
        SELECT * FROM UNNEST(
          ${chunkIds}::uuid[],
          ${cached.map(() => params.noteId)}::uuid[],
          ${cached.map(() => params.userId)}::uuid[],
          ${cached.map((row) => row.text)}::text[]
        )
      `;
    }
    return {
      oldChunkIds: old.map((row) => row.id),
      cached,
      inserted: chunkIds.map((id) => ({ id })),
    };
    },
  );
  if (!prepared) return 0;

  await afterDatabaseCommit(() => deleteChunkVectors(prepared.oldChunkIds).catch(() => undefined));
  if (!prepared.cached.length) return 0;

  const { cached, inserted } = prepared;
  const vectors = await getChunkVectors(cached.map((row) => row.id));
  const byId = new Map(vectors.map((item) => [item.chunkId, item.vector]));
  const points = inserted.flatMap((row, index) => {
    const vector = byId.get(cached[index].id);
    return vector
      ? [{
          chunkId: row.id,
          documentId: params.noteId,
          userId: params.userId,
          vector,
        }]
      : [];
  });
  if (points.length) {
    afterDatabaseRollback(() => deleteChunkVectors(points.map((point) => point.chunkId)));
    await upsertChunkVectors(points);
  }

  // recheck after writing Qdrant so Trash hides vectors but keeps them for Restore
  const [state] = await sql<{ active: boolean }[]>`
    SELECT deleted_at IS NULL AS active
    FROM app.notes
    WHERE note_id = ${params.noteId}::uuid
      AND user_id = ${params.userId}::uuid
  `;
  const insertedIds = inserted.map((row) => row.id);
  if (!state) {
    // purge may finish before Qdrant gets these vectors. See ADR-0002.
    await deleteChunkVectors(insertedIds).catch(() => undefined);
    await sql`
      DELETE FROM app.chunks
      WHERE id = ANY(${insertedIds}::uuid[])
        AND document_id = ${params.noteId}::uuid
        AND user_id = ${params.userId}::uuid
    `;
    return 0;
  }
  if (!state.active) {
    await setChunkVectorsSearchable(
      insertedIds,
      false,
    ).catch(() => undefined);
  }
  if (points.length < inserted.length) {
    // A missing canonical vector must not look like a finished index.
    // Reindex embeds the note body, which the replay already stored.
    await sql`
      UPDATE app.notes
      SET extracted_text = NULL, reindex_requested_at = COALESCE(reindex_requested_at, NOW())
      WHERE note_id = ${params.noteId}::uuid
        AND user_id = ${params.userId}::uuid
        AND deleted_at IS NULL
    `;
  }
  return points.length;
}
