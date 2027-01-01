import type { z } from "zod";
import { embedText } from "@/lib/rag/embeddings";
import sql from "@/database/pgsql";
import logger from "@/lib/logger";
import type { quizSessionCreateSchema } from "@/lib/validations/schemas";
import { shuffled } from "./normalize-question";
import type { CardState } from "./types";
import { QUIZ_GENERATION_MAX_FAILURES, SESSION_DEFAULTS } from "./types";
import { searchChunkVectors } from "@/lib/qdrant";
import { ApiError } from "@/lib/api-errors";
import { isRecord } from "@/lib/utils/is-record";

export type QuizSessionFilter = z.infer<typeof quizSessionCreateSchema>;
type NoteScope = Extract<QuizSessionFilter, { filterType: "course" | "module" | "note" | "all" }>;

// a card reviewed this recently is not worth a retention check yet
const RETENTION_MIN_AGE_MS = 12 * 60 * 60 * 1000;
const SEARCH_CHUNK_LIMIT = 30;

export interface CandidateCard {
  id: string;
  due: string | Date;
  state: CardState;
  last_review: string | Date | null;
}

interface IdRow {
  id: string;
}

export interface SessionCandidates {
  dueCards: CandidateCard[];
  newCards: CandidateCard[];
  retentionCards: CandidateCard[];
  uncoveredChunkIds: string[];
  /** chunks in scope that pass the archive and failure filters, covered or not */
  activeChunkIds: string[];
}

export interface SelectionResult {
  due: CandidateCard[];
  new: CandidateCard[];
  retention: CandidateCard[];
}

function time(value: string | Date): number {
  return new Date(value).getTime();
}

/**
 * Split the session between due reviews, unseen cards and retention checks by
 * the configured weights. Rounding overflow is trimmed from the lowest priority
 * bucket, then unused slots are backfilled in priority order so a short bucket
 * never leaves the session smaller than it could be.
 */
export function allocateSlots(
  sizes: readonly [number, number, number],
  maxQuestions: number,
): [number, number, number] {
  const weights = [
    SESSION_DEFAULTS.weightDue,
    SESSION_DEFAULTS.weightNew,
    SESSION_DEFAULTS.weightRetention,
  ];
  const counts = sizes.map((size, i) =>
    Math.min(size, Math.round(maxQuestions * weights[i])),
  ) as [number, number, number];

  let overflow = counts[0] + counts[1] + counts[2] - maxQuestions;
  for (let i = counts.length - 1; i >= 0 && overflow > 0; i--) {
    const cut = Math.min(overflow, counts[i]);
    counts[i] -= cut;
    overflow -= cut;
  }

  let remaining = maxQuestions - (counts[0] + counts[1] + counts[2]);
  for (let i = 0; i < counts.length && remaining > 0; i++) {
    const add = Math.min(remaining, sizes[i] - counts[i]);
    counts[i] += add;
    remaining -= add;
  }
  return counts;
}

export function selectCards(
  candidates: Pick<SessionCandidates, "dueCards" | "newCards" | "retentionCards">,
  maxQuestions: number,
  priorityIds: ReadonlySet<string> = new Set(),
): SelectionResult {
  const [dueCount, newCount, retentionCount] = allocateSlots(
    [
      candidates.dueCards.length,
      candidates.newCards.length,
      candidates.retentionCards.length,
    ],
    maxQuestions,
  );
  const priority = (a: CandidateCard, b: CandidateCard) => Number(priorityIds.has(b.id)) - Number(priorityIds.has(a.id));
  const byDue = (a: CandidateCard, b: CandidateCard) => priority(a, b) || time(a.due) - time(b.due);

  return {
    // most overdue first, and new cards in the order they were generated
    due: [...candidates.dueCards].sort(byDue).slice(0, dueCount),
    new: [...candidates.newCards].sort(byDue).slice(0, newCount),
    retention: shuffled(candidates.retentionCards).sort(priority).slice(0, retentionCount),
  };
}

export function sessionCardIds(
  selection: SelectionResult,
  maxQuestions: number,
): string[] {
  return [
    ...new Set(
      [...selection.due, ...selection.new, ...selection.retention].map(
        ({ id }) => id,
      ),
    ),
  ].slice(0, maxQuestions);
}

function rowIds(rows: IdRow[]): string[] {
  return rows.map(({ id }) => id);
}

async function chatNoteIds(userId: string, sessionId: string): Promise<string[]> {
  const messages = await sql<{ sources: unknown }[]>`
    SELECT cm.sources FROM app.chat_messages cm
    JOIN app.chat_sessions cs ON cs.id = cm.session_id
    WHERE cs.id = ${sessionId}::uuid AND cs.user_id = ${userId}::uuid
  `;
  const ids = messages.flatMap(({ sources }) => Array.isArray(sources) ? sources : [])
    .flatMap((source: unknown) => isRecord(source) && typeof source.id === "string" ? [source.id] : []);
  return [...new Set(ids)];
}

function inScope(scope: NoteScope) {
  switch (scope.filterType) {
    case "course": return sql`AND n.canvas_course_id = ${scope.filterValue}::bigint`;
    case "module": return sql`AND n.canvas_module_id = ${scope.filterValue}::bigint`;
    case "note": return sql`AND n.note_id = ANY(${scope.filterValue}::uuid[])`;
    case "all": return sql``;
  }
}

async function searchChunkIds(userId: string, query: string): Promise<string[]> {
  let chunkIds: string[];
  try {
    const vector = await embedText(query);
    const hits = await searchChunkVectors({
      userId,
      vector,
      limit: SEARCH_CHUNK_LIMIT,
    });
    chunkIds = hits.map((hit) => hit.chunkId);
  } catch (error) {
    logger.warn("quiz semantic search failed", { error });
    throw new ApiError(503, "Couldn’t search your notes. Try again.");
  }
  if (chunkIds.length === 0) return [];

  const rows = await sql<IdRow[]>`
    SELECT c.id
    FROM app.chunks c
    JOIN app.notes n ON n.note_id = c.document_id
    WHERE c.user_id = ${userId}::uuid
      AND c.id = ANY(${chunkIds}::uuid[])
      AND n.deleted_at IS NULL
  `;
  const available = new Set(rowIds(rows));
  return chunkIds.filter((id) => available.has(id));
}

/** Resolve a session filter to the live chunks of the user's non-deleted notes. */
export async function resolveChunkIds(
  userId: string,
  filter: QuizSessionFilter,
): Promise<string[]> {
  if (filter.filterType === "search") return searchChunkIds(userId, filter.filterValue);
  const scope: NoteScope = filter.filterType === "chat_session"
    ? { filterType: "note", filterValue: await chatNoteIds(userId, filter.filterValue) }
    : filter;
  return rowIds(await sql<IdRow[]>`
    SELECT c.id FROM app.chunks c
    JOIN app.notes n ON c.document_id = n.note_id
    WHERE c.user_id = ${userId}::uuid AND n.deleted_at IS NULL ${inScope(scope)}
  `);
}

// resolve notes independently of chunks so unindexed notes can have manual cards
export async function resolveNoteIds(
  userId: string,
  filter: QuizSessionFilter,
  chunkIds: string[],
): Promise<string[]> {
  if (filter.filterType === "search") {
    return rowIds(await sql<IdRow[]>`
      SELECT DISTINCT document_id AS id FROM app.chunks
      WHERE user_id = ${userId}::uuid AND id = ANY(${chunkIds}::uuid[])
    `);
  }
  if (filter.filterType === "chat_session") return chatNoteIds(userId, filter.filterValue);
  return rowIds(await sql<IdRow[]>`
    SELECT n.note_id AS id FROM app.notes n
    WHERE n.user_id = ${userId}::uuid AND n.deleted_at IS NULL
      AND n.is_folder = false ${inScope(filter)}
  `);
}

/**
 * Bucket cards from the selected notes by FSRS state. Archived courses are left
 * out, and chunks with no card yet are reported so generation can cover them.
 */
export async function getSessionCandidates(
  userId: string,
  chunkIds: string[],
  now: Date,
  noteIds: string[],
  examDueIds: ReadonlySet<string> = new Set(),
  examManagedIds: ReadonlySet<string> = new Set(),
): Promise<SessionCandidates> {
  const [cards, activeChunks] = await Promise.all([
    sql<Array<CandidateCard & { chunk_id: string | null }>>`
      SELECT qc.id, qc.due, qc.state, qc.last_review, qq.chunk_id
      FROM app.quiz_cards qc
      JOIN app.quiz_questions qq ON qc.question_id = qq.id AND qq.user_id = qc.user_id
      JOIN app.notes n ON n.note_id = qq.note_id AND n.user_id = qc.user_id
      WHERE qc.user_id = ${userId}::uuid
        AND n.deleted_at IS NULL
        AND n.note_id = ANY(${noteIds}::uuid[])
        AND NOT app.course_archived(${userId}::uuid, n.canvas_course_id)
    `,
    sql<IdRow[]>`
      SELECT c.id
      FROM app.chunks c
      JOIN app.notes n ON n.note_id = c.document_id
      WHERE c.user_id = ${userId}::uuid
        AND c.id = ANY(${chunkIds}::uuid[])
        AND n.deleted_at IS NULL
        AND c.quiz_generation_failures < ${QUIZ_GENERATION_MAX_FAILURES}
        AND NOT app.course_archived(${userId}::uuid, n.canvas_course_id)
    `,
  ]);

  const nowMs = now.getTime();
  const dueCards: CandidateCard[] = [];
  const newCards: CandidateCard[] = [];
  const retentionCards: CandidateCard[] = [];
  for (const card of cards) {
    if (card.state === "new" && (!examManagedIds.has(card.id) || examDueIds.has(card.id))) {
      newCards.push(card);
    } else if (time(card.due) <= nowMs || examDueIds.has(card.id)) {
      dueCards.push(card);
    } else if (
      !examManagedIds.has(card.id) &&
      card.state === "review" &&
      card.last_review !== null &&
      nowMs - time(card.last_review) >= RETENTION_MIN_AGE_MS
    ) {
      retentionCards.push(card);
    }
  }

  const covered = new Set(cards.map(({ chunk_id }) => chunk_id));
  const activeChunkIds = rowIds(activeChunks);
  const uncoveredChunkIds = activeChunkIds.filter((id) => !covered.has(id));

  return { dueCards, newCards, retentionCards, uncoveredChunkIds, activeChunkIds };
}
