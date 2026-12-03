import sql from "@/database/pgsql";
import { ApiError } from "@/lib/api-errors";
import { readTags } from "@/lib/notes/frontmatter";
import { MAX_ANKI_CARDS, type AnkiExportCard, type AnkiImportCard } from "./anki";
import { AnkiPackageError } from "./anki-archive";
import { getQuizDashboardCourses } from "./dashboard";
import { normalizeQuizOptions, stripQuizArtifacts } from "./normalize-question";

const MAX_EXPORT_TEXT_BYTES = 6 * 1024 ** 2;
const IMPORT_BATCH_SIZE = 250;

type ExportScope = { noteId: string } | { courseId: number };
type ExportRow = Pick<AnkiExportCard, "question_type" | "bloom_level" | "question_text" | "correct_answer" | "explanation"> & {
  card_id: string;
  anki_guid: string | null;
  anki_tags: string[] | null;
  updated_at: Date;
  options: unknown;
  frontmatter: string | null;
  exceeds_limit: false;
};

async function exportGrouping(userId: string, scope: ExportScope) {
  if ("noteId" in scope) {
    const [note] = await sql<{ title: string | null; canvas_course_id: number | null }[]>`
      SELECT title, canvas_course_id FROM app.notes
      WHERE note_id = ${scope.noteId}::uuid AND user_id = ${userId}::uuid
        AND deleted_at IS NULL AND NOT is_folder
    `;
    if (!note) throw new ApiError(404, "Note not found");
    const courses = note.canvas_course_id === null ? [] : await getQuizDashboardCourses(userId, { includeArchived: true });
    const course = courses.find((item) => item.courseId === String(note.canvas_course_id));
    return { name: note.title?.replace(/\.md$/i, "").trim() || "OghmaNotes", courseName: course?.courseName };
  }
  const courses = await getQuizDashboardCourses(userId, { includeArchived: true });
  const course = courses.find((item) => item.courseId === String(scope.courseId));
  if (!course) throw new ApiError(404, "Course not found");
  return { name: course.courseName, courseName: course.courseName };
}

export async function loadAnkiExport(userId: string, scope: ExportScope) {
  const { name, courseName } = await exportGrouping(userId, scope);
  const grouping = "noteId" in scope
    ? sql`n.note_id = ${scope.noteId}::uuid`
    : sql`n.canvas_course_id = ${scope.courseId}::integer`;
  const rows = await sql<(ExportRow | { card_id: null; exceeds_limit: boolean })[]>`
    WITH selected AS (
      SELECT qc.id AS card_id, qq.question_type, qq.bloom_level, qq.question_text,
             qq.correct_answer, qq.explanation, qq.options, qq.updated_at,
             CASE WHEN qq.anki_ordinal = 0 THEN qq.anki_guid END AS anki_guid, qq.anki_tags,
             CASE WHEN n.content LIKE '---%' THEN
               substring(left(n.content, 8192) FROM '^---[^\\n]*\\n.*?\\n---[^\\n]*')
             END AS frontmatter
      FROM app.quiz_cards qc
      JOIN app.quiz_questions qq ON qq.id = qc.question_id AND qq.user_id = qc.user_id
      JOIN app.notes n ON n.note_id = qq.note_id AND n.user_id = qc.user_id
      WHERE qc.user_id = ${userId}::uuid AND n.deleted_at IS NULL AND NOT n.is_folder
        AND ${grouping}
      LIMIT ${MAX_ANKI_CARDS + 1}
    ), budget AS (
      SELECT count(*) > ${MAX_ANKI_CARDS} OR COALESCE(sum(
        octet_length(question_text) + octet_length(correct_answer) + octet_length(explanation) +
        COALESCE(octet_length(options::text), 0) + COALESCE(octet_length(frontmatter), 0) +
        COALESCE(octet_length(anki_tags::text), 0)
      ), 0) > ${MAX_EXPORT_TEXT_BYTES} AS exceeds_limit
      FROM selected
    )
    SELECT selected.*, budget.exceeds_limit
    FROM budget LEFT JOIN selected ON NOT budget.exceeds_limit
    ORDER BY selected.updated_at, selected.card_id
  `;
  if (rows[0]?.exceeds_limit) throw new AnkiPackageError("too_large");
  const cards = rows.flatMap((row): AnkiExportCard[] => row.card_id === null ? [] : [{
    cardId: row.card_id,
    sourceGuid: row.anki_guid,
    modified: row.updated_at,
    question_type: row.question_type,
    bloom_level: row.bloom_level,
    question_text: stripQuizArtifacts(row.question_text),
    correct_answer: stripQuizArtifacts(row.correct_answer),
    explanation: stripQuizArtifacts(row.explanation),
    options: normalizeQuizOptions(row.options, { shuffle: false }),
    tags: [
      ...readTags(row.frontmatter),
      ...(row.anki_tags ?? []),
      ...(courseName ? [`course::${courseName}`] : []),
    ],
  }]);
  if (!cards.length) throw new ApiError(404, "No cards to export");
  return { name, cards };
}

export async function saveAnkiImport(userId: string, noteId: string, cards: readonly AnkiImportCard[]) {
  return sql.begin(async (tx) => {
    const [note] = await tx`
      SELECT note_id FROM app.notes
      WHERE note_id = ${noteId}::uuid AND user_id = ${userId}::uuid
        AND deleted_at IS NULL AND NOT is_folder
      FOR SHARE
    `;
    if (!note) throw new ApiError(404, "Note not found");

    // take overlapping unique-index locks in the same order across imports
    const sorted = [...cards].sort((a, b) => a.guid < b.guid ? -1 : a.guid > b.guid ? 1 : a.ordinal - b.ordinal);
    let added = 0;
    for (let offset = 0; offset < cards.length; offset += IMPORT_BATCH_SIZE) {
      const batch = sorted.slice(offset, offset + IMPORT_BATCH_SIZE);
      const [result] = await tx<{ count: number }[]>`
        WITH imported AS (
          SELECT * FROM jsonb_to_recordset(${JSON.stringify(batch.map((card) => ({
            source_card_id: card.sourceCardId, guid: card.guid, ordinal: card.ordinal, tags: card.tags,
            question_type: card.question_type, bloom_level: card.bloom_level,
            question_text: card.question_text, correct_answer: card.correct_answer,
            explanation: card.explanation, options: card.options,
          })))}::text::jsonb) AS input(
            source_card_id uuid, guid text, ordinal integer, tags text[],
            question_type text, bloom_level integer, question_text text,
            correct_answer text, explanation text, options jsonb
          )
        ), questions AS (
          INSERT INTO app.quiz_questions (
            user_id, note_id, origin, question_type, bloom_level, question_text, correct_answer,
            explanation, options, anki_guid, anki_ordinal, anki_tags
          )
          SELECT ${userId}::uuid, ${noteId}::uuid, 'anki', i.question_type, i.bloom_level, i.question_text,
                 i.correct_answer, i.explanation, i.options, i.guid, i.ordinal, i.tags
          FROM imported i
          WHERE NOT EXISTS (
            SELECT 1 FROM app.quiz_cards qc WHERE qc.id = i.source_card_id AND qc.user_id = ${userId}::uuid
          )
          ORDER BY i.guid COLLATE "C", i.ordinal
          ON CONFLICT (user_id, anki_guid, anki_ordinal) WHERE anki_guid IS NOT NULL DO NOTHING
          RETURNING id
        ), created AS (
          INSERT INTO app.quiz_cards (user_id, question_id)
          SELECT ${userId}::uuid, id FROM questions
          RETURNING id
        )
        SELECT count(*)::int AS count FROM created
      `;
      added += result.count;
    }
    return { added, duplicates: cards.length - added };
  });
}
