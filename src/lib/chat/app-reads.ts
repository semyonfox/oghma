import sql from "@/database/pgsql";
import { likeContains } from "@/lib/utils/like";

const MAX_FILES = 300;

export async function listLibraryFiles(
  userId: string,
  { folderId, query, foldersOnly }: { folderId?: string; query?: string; foldersOnly: boolean },
) {
  const rows = await sql<{ id: string; title: string; kind: string; folderId: string | null }[]>`
    WITH RECURSIVE library AS (
      SELECT n.note_id, n.title, n.is_folder, ti.parent_id, 0 AS depth,
        -- a PDF and its extracted text sit in a folder with the same name and read as one item
        n.is_folder AND EXISTS (
          SELECT 1 FROM app.tree_items ct JOIN app.notes c ON c.note_id = ct.note_id
          WHERE ct.user_id = ti.user_id AND ct.parent_id = n.note_id AND c.deleted_at IS NULL AND lower(c.title) = lower(n.title) || '.pdf'
        ) AS document
      FROM app.tree_items ti
      JOIN app.notes n ON n.note_id = ti.note_id AND n.user_id = ti.user_id AND n.deleted_at IS NULL
      WHERE ti.user_id = ${userId}::uuid AND ti.parent_id IS NOT DISTINCT FROM ${folderId ?? null}::uuid
      UNION
      SELECT n.note_id, n.title, n.is_folder, ti.parent_id, library.depth + 1,
        n.is_folder AND EXISTS (
          SELECT 1 FROM app.tree_items ct JOIN app.notes c ON c.note_id = ct.note_id
          WHERE ct.user_id = ti.user_id AND ct.parent_id = n.note_id AND c.deleted_at IS NULL AND lower(c.title) = lower(n.title) || '.pdf'
        )
      FROM library
      JOIN app.tree_items ti ON ti.parent_id = library.note_id AND ti.user_id = ${userId}::uuid
      JOIN app.notes n ON n.note_id = ti.note_id AND n.user_id = ti.user_id AND n.deleted_at IS NULL
      WHERE NOT library.document
    )
    SELECT note_id AS id, title, parent_id AS "folderId",
      CASE WHEN document THEN 'document' WHEN is_folder THEN 'folder' ELSE 'file' END AS kind
    FROM library
    WHERE (${!foldersOnly} OR (is_folder AND NOT document))
      AND (${query ?? null}::text IS NULL OR title ILIKE ${likeContains(query ?? "")})
    ORDER BY depth, title
    LIMIT ${MAX_FILES + 1}
  `;
  return {
    untrusted: true,
    files: rows.slice(0, MAX_FILES),
    ...(rows.length > MAX_FILES && { more: "Too many to list. Ask about one folder with folderId, or search with query." }),
  };
}

export async function listUpcomingDeadlines(userId: string) {
  const [deadlines, courses] = await Promise.all([
    sql`
      SELECT id, CASE WHEN source = 'canvas' THEN 'assignment' ELSE 'task' END AS kind, title, course_name AS course,
        due_at AS "dueAt", lock_at AS "availableUntil", submitted_at IS NOT NULL AS "handedIn",
        estimated_hours::float8 AS "estimatedHours"
      FROM app.assignments a
      WHERE user_id = ${userId}::uuid AND status <> 'done'
        AND (due_at > NOW() - INTERVAL '14 days' OR (due_at IS NULL AND source = 'manual'))
        AND NOT app.course_archived(a.user_id, a.canvas_course_id)
      UNION ALL
      SELECT id, 'exam', name,
        (SELECT course_name FROM app.assignments a WHERE a.user_id = e.user_id AND a.canvas_course_id = e.canvas_course_id LIMIT 1),
        exam_at, NULL, false, estimated_hours::float8
      FROM app.study_exams e
      WHERE user_id = ${userId}::uuid AND exam_at > NOW() AND NOT app.course_archived(e.user_id, e.canvas_course_id)
      ORDER BY "dueAt" NULLS LAST
      LIMIT 100
    `,
    sql<{ course: string }[]>`
      SELECT DISTINCT course_name AS course FROM app.assignments a
      WHERE user_id = ${userId}::uuid AND course_name IS NOT NULL AND NOT app.course_archived(a.user_id, a.canvas_course_id)
      ORDER BY 1 LIMIT 40
    `,
  ]);
  return { untrusted: true, deadlines, courses: courses.map((row) => row.course) };
}
