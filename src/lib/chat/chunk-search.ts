import logger from "@/lib/logger";
import sql from "@/database/pgsql";
import { embedText } from "@/lib/rag/embeddings";
import { searchChunkVectors } from "@/lib/qdrant";
import { getChatMaxDistance, getRagChunkSize } from "@/lib/ai-config";
import { MAX_CHUNK_SIZE_MULTIPLIER } from "@/lib/rag/chunking";
import { Metrics } from "@/lib/metrics";
import { buildInternalNoteHref } from "@/lib/notes/internal-links";
import { hydrateOwnedNoteChunks } from "@/lib/rag/owned-note-chunks";
import { markPdfPages } from "@/lib/rag/pdf-pages";
import { likeContains } from "@/lib/utils/like";

const MAX_RESULTS = 12;
const QUERY_LIMIT = 10;

type ChatChunkSearchMode = "semantic" | "exact" | "both";

export interface ChatChunkHit {
  noteId: string;
  title: string;
  chunkId: string;
  text: string;
  source: string;
  /** opens the file the passage came from, not the text extracted from it */
  link: string;
}

interface SearchChatChunksParams {
  userId: string;
  query: string;
  mode: ChatChunkSearchMode;
  scopedNoteIds?: string[] | null;
}

interface ChunkSearchRow {
  note_id: string;
  title: string | null;
  chunk_id: string;
  chunk_text: string;
}

interface NoteSearchRow {
  note_id: string;
  title: string | null;
  snippet: string;
}

function normalizePassage(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, getRagChunkSize() * MAX_CHUNK_SIZE_MULTIPLIER);
}

export async function searchChatChunks({
  userId,
  query,
  mode,
  scopedNoteIds,
}: SearchChatChunksParams): Promise<ChatChunkHit[]> {
  if (scopedNoteIds?.length === 0) return [];
  const scoped = !!(scopedNoteIds && scopedNoteIds.length > 0);
  const seenChunkIds = new Set<string>();
  const results: FoundPassage[] = [];

  const add = (
    noteId: string,
    title: string,
    chunkId: string,
    text: string,
    source: string,
  ) => {
    if (seenChunkIds.has(chunkId)) return;
    seenChunkIds.add(chunkId);
    results.push({
      noteId,
      title,
      chunkId,
      text: normalizePassage(text),
      source,
    });
  };

  if (mode === "semantic" || mode === "both") {
    try {
      const searchStartedAt = Date.now();
      const vec = await embedText(query);
      const hits = await searchChunkVectors({
        userId,
        vector: vec,
        documentIds: scoped ? scopedNoteIds : null,
        maxDistance: getChatMaxDistance(),
        limit: QUERY_LIMIT,
      });
      void Metrics.searchLatency("semantic", Date.now() - searchStartedAt);
      const chunks = await hydrateOwnedNoteChunks(userId, hits);

      for (const chunk of chunks) {
        add(
          chunk.noteId,
          chunk.title || "Untitled",
          chunk.chunkId,
          chunk.text,
          "semantic",
        );
      }
    } catch (error) {
      logger.warn("chat semantic search unavailable, using keyword match", { error });
      void Metrics.searchLatency("semantic", 0);
    }
  }

  if (mode === "exact" || mode === "both") {
    const exactSearchStartedAt = Date.now();
    const pattern = likeContains(query);

    // stemming and stop words let a question find its important words in any order
    // phrase matches keep priority, including literal punctuation such as 100%_done
    const chunkRows = await sql<ChunkSearchRow[]>`
      WITH terms AS (
        SELECT tsvector_to_array(to_tsvector('english', ${query})) AS words
      ), candidates AS MATERIALIZED (
        SELECT n.note_id, n.title, c.id AS chunk_id, c.text AS chunk_text,
          tsvector_to_array(to_tsvector('english', c.text)) AS words,
          c.text ILIKE ${pattern} AS phrase_match
        FROM app.chunks c
        JOIN app.notes n ON n.note_id = c.document_id
        CROSS JOIN terms
        WHERE (c.text ILIKE ${pattern} OR to_tsvector('english', c.text) @@
          websearch_to_tsquery('english', array_to_string(terms.words, ' OR ')))
          AND c.user_id = ${userId}::uuid
          AND n.user_id = ${userId}::uuid
          AND (${scopedNoteIds ?? null}::uuid[] IS NULL OR n.note_id = ANY(${scopedNoteIds ?? null}::uuid[]))
          AND n.is_folder = false AND n.deleted_at IS NULL
      )
      SELECT note_id, title, chunk_id, chunk_text
      FROM candidates CROSS JOIN terms
      WHERE phrase_match OR (SELECT COUNT(*) FROM unnest(terms.words) AS term(word)
        WHERE term.word = ANY(candidates.words)) >= GREATEST(1, CEIL(cardinality(terms.words) * 0.6))
      ORDER BY phrase_match DESC,
        (SELECT COUNT(*) FROM unnest(terms.words) AS term(word)
          WHERE term.word = ANY(candidates.words)) DESC,
        chunk_id
      LIMIT ${QUERY_LIMIT}
    `;

    for (const row of chunkRows) {
      add(
        row.note_id,
        row.title || "Untitled",
        row.chunk_id,
        row.chunk_text,
        "exact",
      );
    }

    const noteIdsWithChunkHits = new Set(
      results.map((result) => result.noteId),
    );
    // the 100,000 limit has to match idx_notes_keyword_start, phrases are still matched in the whole note
    const noteRows = results.length >= MAX_RESULTS ? [] : await sql<NoteSearchRow[]>`
      WITH terms AS (
        SELECT tsvector_to_array(to_tsvector('english', ${query})) AS words
      ), notes AS (
        SELECT note_id, title,
          COALESCE(NULLIF(TRIM(extracted_text), ''), NULLIF(TRIM(content), ''), '') AS search_text
        FROM app.notes
        WHERE user_id = ${userId}::uuid
          AND (${scopedNoteIds ?? null}::uuid[] IS NULL OR note_id = ANY(${scopedNoteIds ?? null}::uuid[]))
          AND is_folder = false AND deleted_at IS NULL
          AND note_id <> ALL(${[...noteIdsWithChunkHits]}::uuid[])
          AND (COALESCE(NULLIF(TRIM(extracted_text), ''), NULLIF(TRIM(content), ''), '') ILIKE ${pattern} OR NOT EXISTS (
            SELECT 1 FROM app.chunks indexed
            WHERE indexed.document_id = app.notes.note_id AND indexed.user_id = ${userId}::uuid
          ))
      ), candidates AS MATERIALIZED (
        SELECT notes.*, tsvector_to_array(to_tsvector('english', LEFT(search_text, 100000))) AS words,
          search_text ILIKE ${pattern} AS phrase_match
        FROM notes CROSS JOIN terms
        WHERE search_text ILIKE ${pattern} OR to_tsvector('english', LEFT(search_text, 100000)) @@
          websearch_to_tsquery('english', array_to_string(terms.words, ' OR '))
      )
      SELECT note_id, title,
        CASE WHEN phrase_match THEN SUBSTRING(search_text
          FROM GREATEST(POSITION(LOWER(${query}) IN LOWER(search_text)) - 80, 1)
          FOR ${getRagChunkSize() * MAX_CHUNK_SIZE_MULTIPLIER})
        ELSE ts_headline('english', LEFT(search_text, 100000),
          websearch_to_tsquery('english', array_to_string(terms.words, ' OR ')),
          'StartSel=, StopSel=, MaxWords=100, MinWords=60') END AS snippet
      FROM candidates CROSS JOIN terms
      WHERE phrase_match OR (SELECT COUNT(*) FROM unnest(terms.words) AS term(word)
        WHERE term.word = ANY(candidates.words)) >= GREATEST(1, CEIL(cardinality(terms.words) * 0.6))
      ORDER BY phrase_match DESC,
        (SELECT COUNT(*) FROM unnest(terms.words) AS term(word)
          WHERE term.word = ANY(candidates.words)) DESC,
        note_id
      LIMIT ${QUERY_LIMIT}
    `;

    for (const row of noteRows) {
      if (noteIdsWithChunkHits.has(row.note_id)) continue;
      add(
        row.note_id,
        row.title || "Untitled",
        `note:${row.note_id}`,
        row.snippet,
        "exact-note",
      );
    }
    void Metrics.searchLatency("exact", Date.now() - exactSearchStartedAt);
  }

  return addSourceLinks(userId, results.slice(0, MAX_RESULTS));
}

interface PdfSourceRow {
  note_id: string;
  pdf_id: string;
  content: string;
  page_starts: number[] | null;
}

type FoundPassage = Omit<ChatChunkHit, "link">;

/** Point each passage at its original PDF, with the pages marked in its text. */
async function addSourceLinks(
  userId: string,
  passages: FoundPassage[],
): Promise<ChatChunkHit[]> {
  const noteIds = [...new Set(passages.map((passage) => passage.noteId))];
  // an edited extraction no longer lines up with the pages it came from
  const rows = noteIds.length === 0 ? [] : await sql<PdfSourceRow[]>`
    SELECT text_note.note_id, pdf.note_id AS pdf_id, text_note.content,
      CASE WHEN text_note.edited_at IS NULL
        THEN text_note.extraction_coverage->'page_starts' END AS page_starts
    FROM app.notes text_note
    JOIN app.notes pdf ON pdf.note_id = text_note.extracted_from_note_id
    WHERE text_note.note_id = ANY(${noteIds}::uuid[])
      AND text_note.user_id = ${userId}::uuid
      AND pdf.user_id = ${userId}::uuid
      AND pdf.deleted_at IS NULL
      AND (pdf.title ILIKE '%.pdf' OR text_note.extraction_coverage ? 'page_starts')
  `;
  const pdfs = new Map(rows.map((row) => [row.note_id, row]));
  return passages.map((passage) => {
    const pdf = pdfs.get(passage.noteId);
    return {
      ...passage,
      text: pdf?.page_starts
        ? markPdfPages(passage.text, pdf.content, pdf.page_starts)
        : passage.text,
      link: buildInternalNoteHref(pdf?.pdf_id ?? passage.noteId),
    };
  });
}
