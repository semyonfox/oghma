import type postgres from "postgres";
import sql from "@/database/pgsql";
import { ApiError } from "@/lib/api-errors";
import { extractionBundleTitle } from "@/lib/notes/extraction-bundle";
import { lockUserTree } from "@/lib/notes/storage/lock-user-tree";
import { trashNotes } from "@/lib/notes/storage/note-lifecycle";
import { updateVectorVisibility } from "@/lib/notes/storage/vector-visibility";

interface ImportedNote {
  id: string;
  title: string;
  isFolder: boolean;
  parentId: string | null;
  sourceId: string | null;
  edited: boolean;
}

/**
 * Moves everything one import added to Trash. Files whose text the user has
 * edited since stay, and so does any folder that still holds something.
 */
export async function undoVaultImport(userId: string, jobId: string): Promise<{ removed: number; kept: number }> {
  const result = await sql.begin(async (tx: postgres.TransactionSql) => {
    await lockUserTree(tx, userId);
    const [job] = await tx<{ status: string }[]>`
      SELECT status FROM app.canvas_import_jobs
      WHERE id = ${jobId}::uuid AND user_id = ${userId}::uuid AND type = 'vault-import'
      FOR UPDATE
    `;
    if (!job) throw new ApiError(404, "Import not found");
    if (!["complete", "failed", "cancelled"].includes(job.status)) {
      throw new ApiError(409, "This import is still running");
    }

    const made = await tx<ImportedNote[]>`
      WITH item AS (
        SELECT note_id FROM app.vault_import_items
        WHERE user_id = ${userId}::uuid AND job_id = ${jobId}::uuid
      )
      SELECT n.note_id AS id, n.title, n.is_folder AS "isFolder", t.parent_id AS "parentId",
             n.extracted_from_note_id AS "sourceId", n.edited_at IS NOT NULL AS edited
      FROM app.notes n
      LEFT JOIN app.tree_items t ON t.note_id = n.note_id AND t.user_id = n.user_id
      WHERE n.user_id = ${userId}::uuid AND n.deleted_at IS NULL
        AND (n.note_id IN (SELECT note_id FROM item)
             OR n.extracted_from_note_id IN (SELECT note_id FROM item))
      FOR UPDATE OF n
    `;
    const files = made.filter((note) => !note.isFolder);
    // a file and the text taken from it stay or go together
    const kept = new Set(files.filter((note) => note.edited).map((note) => note.sourceId ?? note.id));
    const going = new Map(files
      .filter((note) => !kept.has(note.sourceId ?? note.id))
      .map((note) => [note.id, note.parentId]));

    // the folder made around a pdf and its text isn't in the import's own list
    const wrappers = await tx<{ id: string; title: string; parentId: string | null }[]>`
      SELECT n.note_id AS id, n.title, t.parent_id AS "parentId"
      FROM app.notes n
      JOIN app.tree_items t ON t.note_id = n.note_id AND t.user_id = n.user_id
      JOIN app.vault_import_plans plan ON plan.job_id = ${jobId}::uuid
      WHERE n.user_id = ${userId}::uuid AND n.is_folder AND n.deleted_at IS NULL
        AND n.note_id = ANY(${[...going.values()].filter((id) => id !== null)}::uuid[])
        AND n.created_at >= plan.confirmed_at
      FOR UPDATE OF n
    `;
    const folders = new Map(made.filter((note) => note.isFolder).map((note) => [note.id, note.parentId]));
    for (const wrapper of wrappers) {
      const wraps = files.some((note) => note.parentId === wrapper.id && extractionBundleTitle(note.title) === wrapper.title);
      if (wraps) folders.set(wrapper.id, wrapper.parentId);
    }
    const children = await tx<{ id: string; parentId: string }[]>`
      SELECT t.note_id AS id, t.parent_id AS "parentId"
      FROM app.tree_items t
      JOIN app.notes n ON n.note_id = t.note_id AND n.user_id = t.user_id AND n.deleted_at IS NULL
      WHERE t.user_id = ${userId}::uuid AND t.parent_id = ANY(${[...folders.keys()]}::uuid[])
    `;
    for (let found = true; found;) {
      found = false;
      for (const [id, parentId] of folders) {
        if (going.has(id) || children.some((child) => child.parentId === id && !going.has(child.id))) continue;
        going.set(id, parentId);
        found = true;
      }
    }

    // a folder and what was in it come back from Trash together
    const roots = new Map<string, string[]>();
    for (const id of going.keys()) {
      let root = id;
      for (let up = going.get(root); up && going.has(up); up = going.get(root)) root = up;
      roots.set(root, [...(roots.get(root) ?? []), id]);
    }
    for (const [root, noteIds] of roots) await trashNotes(tx, userId, root, noteIds);
    await tx`UPDATE app.vault_import_plans SET undone_at = NOW() WHERE job_id = ${jobId}::uuid`;
    return {
      ids: [...going.keys()],
      removed: files.filter((note) => going.has(note.id) && !note.sourceId).length,
      kept: kept.size,
    };
  });

  await updateVectorVisibility(userId, result.ids, false);
  return { removed: result.removed, kept: result.kept };
}
