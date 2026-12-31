import type postgres from "postgres";
import sql, { afterDatabaseCommit } from "@/database/pgsql";
import { isSharedImportedFileKey } from "@/lib/canvas/import-cache";
import logger from "@/lib/logger";
import { markerAssetPrefix } from "@/lib/marker/output";
import { deleteChunkVectors, setChunkVectorsSearchable } from "@/lib/qdrant";
import { lockUserTree } from "@/lib/notes/storage/lock-user-tree";
import { updateVectorVisibility } from "@/lib/notes/storage/vector-visibility";
import { getStorageProvider } from "@/lib/storage/init";
import { lockVaultArtifacts } from "@/lib/vault/artifacts";

const DEFAULT_TRASH_RETENTION_DAYS = 30;
const MAX_TRASH_RETENTION_DAYS = 365;
const DEFAULT_RETENTION_BATCH_SIZE = 50;
const MAX_RETENTION_BATCH_SIZE = 250;
const STORAGE_DELETE_CONCURRENCY = 8;

type TransactionSql = postgres.TransactionSql;

interface NoteTreeRow {
  note_id: string;
  title: string;
  is_folder: boolean;
  parent_id: string | null;
}

interface TrashRootRow {
  note_id: string;
  title: string;
  is_folder: boolean;
  deleted_at: Date | string;
  trash_expires_at: Date | string;
  item_count: number | string;
  original_path: string[] | null;
}

interface CleanupTaskRow {
  id: string;
  lease_token: string;
  user_id: string;
  note_ids: string[] | null;
  chunk_ids: string[] | null;
  object_keys: string[] | null;
  object_prefixes: string[] | null;
}

export interface TrashRoot {
  id: string;
  title: string;
  isFolder: boolean;
  deletedAt: string;
  purgeAt: string;
  originalPath: string[];
  descendantCount: number;
}

export interface TrashTransitionResult {
  rootId: string;
  noteIds: string[];
  purgeAt: string;
}

export interface PermanentDeleteResult {
  noteIds: string[];
  cleanupTaskId: string | null;
  objectKeys: number;
}

function boundedInteger(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function trashRetentionDays(): number {
  return boundedInteger(
    process.env.TRASH_RETENTION_DAYS,
    DEFAULT_TRASH_RETENTION_DAYS,
    1,
    MAX_TRASH_RETENTION_DAYS,
  );
}

function retentionBatchSize(): number {
  return boundedInteger(
    process.env.RETENTION_CLEANUP_BATCH_SIZE,
    DEFAULT_RETENTION_BATCH_SIZE,
    1,
    MAX_RETENTION_BATCH_SIZE,
  );
}

function uniqueStrings(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

async function runInChunks(
  values: string[],
  run: (value: string) => Promise<void>,
): Promise<void> {
  for (let i = 0; i < values.length; i += STORAGE_DELETE_CONCURRENCY) {
    await Promise.all(values.slice(i, i + STORAGE_DELETE_CONCURRENCY).map(run));
  }
}

function isSafeCleanupPrefix(userId: string, prefix: string): boolean {
  const vaultRoot = `vault/${userId}/`;
  return prefix.startsWith(vaultRoot) &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/$/i.test(
      prefix.slice(vaultRoot.length),
    );
}

function asIsoDate(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value ?? "");
  return Number.isNaN(parsed.valueOf()) ? new Date().toISOString() : parsed.toISOString();
}

async function selectActiveSubtree(
  tx: TransactionSql,
  userId: string,
  rootNoteId: string,
): Promise<NoteTreeRow[]> {
  return (await tx`
    WITH RECURSIVE subtree(note_id) AS (
      SELECT n.note_id
      FROM app.notes n
      WHERE n.note_id = ${rootNoteId}::uuid
        AND n.user_id = ${userId}::uuid
        AND n.deleted_at IS NULL

      UNION

      SELECT child.note_id
      FROM app.tree_items child_tree
      JOIN subtree parent ON parent.note_id = child_tree.parent_id
      JOIN app.notes child ON child.note_id = child_tree.note_id
      WHERE child_tree.user_id = ${userId}::uuid
        AND child.user_id = ${userId}::uuid
        AND child.deleted_at IS NULL
    )
    SELECT n.note_id, n.title, n.is_folder, tree.parent_id
    FROM app.notes n
    LEFT JOIN app.tree_items tree
      ON tree.note_id = n.note_id AND tree.user_id = ${userId}::uuid
    WHERE n.note_id IN (SELECT note_id FROM subtree)
      AND n.user_id = ${userId}::uuid
    FOR UPDATE OF n
  `) as NoteTreeRow[];
}

async function cancelNoteProcessing(
  tx: TransactionSql,
  userId: string,
  noteIds: string[],
  reason: string,
): Promise<void> {
  if (noteIds.length === 0) return;

  // Marker completion and Canvas retry paths use these state transitions as
  // their compare-and-swap fence. Work already on a GPU cannot be unsent, but
  // it can no longer publish a result for a trashed note.
  await tx`
    UPDATE app.marker_jobs
    SET status = 'cancelled', error = ${reason}, completed_at = NOW(), updated_at = NOW()
    WHERE user_id = ${userId}::uuid
      AND note_id = ANY(${noteIds}::uuid[])
      AND status NOT IN ('completed', 'failed', 'invalid_result', 'cancelled')
  `;

  await tx`
    UPDATE app.canvas_imports
    SET status = 'cancelled', error_message = ${reason}, updated_at = NOW()
    WHERE user_id = ${userId}::uuid
      AND (
        note_id = ANY(${noteIds}::uuid[])
        OR parent_folder_id = ANY(${noteIds}::uuid[])
        -- Legacy import rows can predate parent_folder_id. For an actual
        -- Canvas course root, use its stable course identity as the fence so
        -- a late worker cannot recreate files at the workspace root.
        OR canvas_course_id IN (
          SELECT canvas_course_id
          FROM app.notes
          WHERE user_id = ${userId}::uuid
            AND note_id = ANY(${noteIds}::uuid[])
            AND is_folder = TRUE
            AND canvas_course_id IS NOT NULL
            AND canvas_module_id IS NULL
            AND canvas_assignment_id IS NULL
        )
      )
      AND status IN (
        'pending', 'downloading', 'processing', 'indexing', 'pending_extract', 'pending_retry',
        'pending_marker', 'pending_cache'
      )
  `;

  await tx`
    UPDATE app.ingestion_jobs
    SET status = 'cancelled', error = ${reason}, updated_at = NOW()
    WHERE user_id = ${userId}::uuid
      AND note_id = ANY(${noteIds}::uuid[])
      AND status NOT IN ('done', 'failed', 'cancelled')
  `;
}

/** Puts notes in Trash as one bundle under a root that is one of them. The caller holds the user's tree lock. */
export async function trashNotes(
  tx: TransactionSql,
  userId: string,
  rootNoteId: string,
  noteIds: string[],
): Promise<Date | string | null> {
  const [updated] = await tx`
    UPDATE app.notes
    SET deleted_at = NOW(),
        trash_root_id = ${rootNoteId}::uuid,
        trash_expires_at = NOW() + (${trashRetentionDays()}::int * INTERVAL '1 day'),
        updated_at = NOW()
    WHERE user_id = ${userId}::uuid
      AND note_id = ANY(${noteIds}::uuid[])
      AND deleted_at IS NULL
    RETURNING trash_expires_at
  `;
  await cancelNoteProcessing(
    tx,
    userId,
    noteIds,
    "Note moved to Trash before processing completed",
  );
  return updated?.trash_expires_at ?? null;
}

export async function moveSubtreeToTrash(
  userId: string,
  rootNoteId: string,
): Promise<TrashTransitionResult | null> {
  return (await moveSubtreesToTrash(userId, [rootNoteId]))[0] ?? null;
}

/** Each root becomes its own Trash bundle, and either all of them move or none do. Roots already gone are left out. */
export async function moveSubtreesToTrash(
  userId: string,
  rootNoteIds: string[],
): Promise<TrashTransitionResult[]> {
  const results = await sql.begin(async (tx: TransactionSql) => {
    await lockUserTree(tx, userId);
    const bundles: TrashTransitionResult[] = [];
    for (const rootId of rootNoteIds) {
      const rows = await selectActiveSubtree(tx, userId, rootId);
      const root = rows.find(
        (row) => String(row.note_id).toLowerCase() === rootId.toLowerCase(),
      );
      if (!root) continue;
      const noteIds = rows.map((row) => String(row.note_id));
      const purgeAt = await trashNotes(tx, userId, rootId, noteIds);
      bundles.push({ rootId, noteIds, purgeAt: asIsoDate(purgeAt) });
    }
    return bundles;
  });

  if (results.length)
    await afterDatabaseCommit(() =>
      updateVectorVisibility(userId, results.flatMap(({ noteIds }) => noteIds), false));

  return results;
}

/** Restore a complete Trash bundle. Individual descendants are never restored alone. */
export async function restoreTrashRoot(
  userId: string,
  rootNoteId: string,
  expectedDeletedAt?: string,
): Promise<TrashTransitionResult | null> {
  const result = await sql.begin(async (tx: TransactionSql) => {
    await lockUserTree(tx, userId);
    const rows = (await tx`
      SELECT n.note_id, n.title, n.is_folder, tree.parent_id
      FROM app.notes n
      LEFT JOIN app.tree_items tree
        ON tree.note_id = n.note_id AND tree.user_id = ${userId}::uuid
      WHERE n.user_id = ${userId}::uuid
        AND n.deleted_at IS NOT NULL
        AND n.trash_root_id = ${rootNoteId}::uuid
      AND (${expectedDeletedAt ?? null}::timestamptz IS NULL OR EXISTS (
        SELECT 1 FROM app.notes observed
        WHERE observed.note_id = ${rootNoteId}::uuid AND observed.user_id = ${userId}::uuid
          AND date_trunc('milliseconds', observed.deleted_at) = ${expectedDeletedAt ?? null}::timestamptz
      ))
      FOR UPDATE OF n
    `) as NoteTreeRow[];

    const root = rows.find(
      (row) => String(row.note_id).toLowerCase() === rootNoteId.toLowerCase(),
    );
    if (!root) return null;
    const noteIds = rows.map((row) => String(row.note_id));

    await tx`
      UPDATE app.notes
      SET deleted_at = NULL,
          trash_root_id = NULL,
          trash_expires_at = NULL,
          updated_at = NOW()
      WHERE user_id = ${userId}::uuid
        AND note_id = ANY(${noteIds}::uuid[])
        AND trash_root_id = ${rootNoteId}::uuid
    `;

    // Legacy deletion used to remove tree rows. Ensure a restored root is
    // always visible even if its old parent was permanently purged earlier.
    await tx`
      INSERT INTO app.tree_items (user_id, note_id, parent_id)
      SELECT ${userId}::uuid, ${rootNoteId}::uuid, NULL
      WHERE NOT EXISTS (
        SELECT 1
        FROM app.tree_items
        WHERE user_id = ${userId}::uuid
          AND note_id = ${rootNoteId}::uuid
      )
    `;

    // The tree only lists children of active folders, so a bundle whose
    // original folder is still in Trash would be restored but unreachable.
    // Put it at the workspace root instead; restoring that folder later does
    // not pull it back.
    await tx`
      UPDATE app.tree_items tree
      SET parent_id = NULL, updated_at = NOW()
      WHERE tree.user_id = ${userId}::uuid
        AND tree.note_id = ${rootNoteId}::uuid
        AND tree.parent_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM app.notes parent
          WHERE parent.note_id = tree.parent_id
            AND parent.user_id = ${userId}::uuid
            AND parent.is_folder = TRUE
            AND parent.deleted_at IS NULL
        )
    `;

    return { rootId: rootNoteId, noteIds };
  });

  if (!result) return null;
  await updateVectorVisibility(userId, result.noteIds, true);

  return { ...result, purgeAt: new Date().toISOString() };
}

async function removeNoteRowsPermanently(
  tx: TransactionSql,
  userId: string,
  noteIds: string[],
): Promise<{ cleanupTaskId: string | null; objectKeys: number }> {
  if (noteIds.length === 0) return { cleanupTaskId: null, objectKeys: 0 };

  const noteRows = (await tx`
    SELECT note_id, s3_key
    FROM app.notes
    WHERE user_id = ${userId}::uuid
      AND note_id = ANY(${noteIds}::uuid[])
    FOR UPDATE
  `) as Array<{ note_id: string; s3_key: string | null }>;
  const ownedIds = noteRows.map((row) => String(row.note_id));
  if (ownedIds.length === 0) return { cleanupTaskId: null, objectKeys: 0 };

  const [attachmentRows, markerRows, chunkRows] = await Promise.all([
    tx<Array<{ s3_key: string | null }>>`
      SELECT s3_key
      FROM app.attachments
      WHERE user_id = ${userId}::uuid
        AND note_id = ANY(${ownedIds}::uuid[])
    `,
    tx<Array<{ result_key: string | null }>>`
      SELECT result_key
      FROM app.marker_jobs
      WHERE user_id = ${userId}::uuid
        AND note_id = ANY(${ownedIds}::uuid[])
    `,
    tx<Array<{ id: string }>>`
      SELECT id
      FROM app.chunks
      WHERE user_id = ${userId}::uuid
        AND document_id = ANY(${ownedIds}::uuid[])
    `,
  ]);

  const objectKeys = uniqueStrings([
    ...noteRows.map((row) => row.s3_key),
    ...attachmentRows.map((row) => row.s3_key),
    ...markerRows.map((row) => row.result_key),
  ]).filter((key) => !isSharedImportedFileKey(key));
  const chunkIds = uniqueStrings(
    chunkRows.map((row) => row.id),
  );

  await cancelNoteProcessing(
    tx,
    userId,
    ownedIds,
    "Note permanently deleted before processing completed",
  );

  const [cleanupTask] = await tx`
    INSERT INTO app.note_deletion_cleanup_tasks
      (user_id, note_ids, chunk_ids, object_keys)
    VALUES (
      ${userId}::uuid,
      ${ownedIds}::uuid[],
      ${chunkIds}::uuid[],
      ${objectKeys}::text[]
    )
    RETURNING id
  `;

  await tx`
    DELETE FROM app.chat_messages
    WHERE session_id IN (
      SELECT id
      FROM app.chat_sessions
      WHERE user_id = ${userId}::uuid
        AND note_id = ANY(${ownedIds}::uuid[])
    )
  `;
  await tx`
    DELETE FROM app.chat_sessions
    WHERE user_id = ${userId}::uuid
      AND note_id = ANY(${ownedIds}::uuid[])
  `;

  await tx`
    DELETE FROM app.quiz_sessions qs
    WHERE qs.user_id = ${userId}::uuid
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(qs.card_ids) AS session_card(card_id)
        JOIN app.quiz_cards qc ON qc.id = session_card.card_id::uuid
        JOIN app.quiz_questions qq ON qq.id = qc.question_id
        WHERE qc.user_id = ${userId}::uuid
          AND qq.user_id = ${userId}::uuid
          AND qq.note_id = ANY(${ownedIds}::uuid[])
      )
  `;
  await tx`
    DELETE FROM app.quiz_reviews
    WHERE user_id = ${userId}::uuid
      AND question_id IN (
        SELECT id
        FROM app.quiz_questions
        WHERE user_id = ${userId}::uuid
          AND note_id = ANY(${ownedIds}::uuid[])
      )
  `;
  await tx`
    DELETE FROM app.quiz_cards
    WHERE user_id = ${userId}::uuid
      AND question_id IN (
        SELECT id
        FROM app.quiz_questions
        WHERE user_id = ${userId}::uuid
          AND note_id = ANY(${ownedIds}::uuid[])
      )
  `;
  await tx`
    DELETE FROM app.quiz_questions
    WHERE user_id = ${userId}::uuid
      AND note_id = ANY(${ownedIds}::uuid[])
  `;

  await tx`
    DELETE FROM app.chunks
    WHERE user_id = ${userId}::uuid
      AND document_id = ANY(${ownedIds}::uuid[])
  `;
  await tx`
    DELETE FROM app.pdf_annotations
    WHERE user_id = ${userId}::uuid
      AND note_id = ANY(${ownedIds}::uuid[])
  `;
  await tx`
    DELETE FROM app.attachments
    WHERE user_id = ${userId}::uuid
      AND note_id = ANY(${ownedIds}::uuid[])
  `;
  await tx`
    DELETE FROM app.ingestion_jobs
    WHERE user_id = ${userId}::uuid
      AND note_id = ANY(${ownedIds}::uuid[])
  `;
  // a later import can have a retained note below a folder in this snapshot
  await tx`
    UPDATE app.canvas_imports
    SET parent_folder_id = NULL, updated_at = NOW()
    WHERE user_id = ${userId}::uuid
      AND parent_folder_id = ANY(${ownedIds}::uuid[])
      AND (note_id IS NULL OR NOT note_id = ANY(${ownedIds}::uuid[]))
  `;
  await tx`
    DELETE FROM app.canvas_imports
    WHERE user_id = ${userId}::uuid
      AND note_id = ANY(${ownedIds}::uuid[])
  `;
  await tx`
    DELETE FROM app.marker_jobs
    WHERE user_id = ${userId}::uuid
      AND note_id = ANY(${ownedIds}::uuid[])
  `;
  // keep notes outside this snapshot reachable before parent FKs cascade
  await tx`
    UPDATE app.tree_items
    SET parent_id = NULL, updated_at = NOW()
    WHERE user_id = ${userId}::uuid
      AND parent_id = ANY(${ownedIds}::uuid[])
      AND NOT note_id = ANY(${ownedIds}::uuid[])
  `;
  await tx`
    DELETE FROM app.tree_items
    WHERE user_id = ${userId}::uuid
      AND note_id = ANY(${ownedIds}::uuid[])
  `;
  await tx`
    DELETE FROM app.notes
    WHERE user_id = ${userId}::uuid
      AND note_id = ANY(${ownedIds}::uuid[])
  `;

  return {
    cleanupTaskId: cleanupTask?.id ?? null,
    objectKeys: objectKeys.length,
  };
}

/** Permanently delete an already-resolved group of user-owned note rows. */
export async function permanentlyDeleteNotes(
  userId: string,
  noteIds: string[],
): Promise<PermanentDeleteResult> {
  const requestedIds = uniqueStrings(noteIds);
  if (requestedIds.length === 0) {
    return { noteIds: [], cleanupTaskId: null, objectKeys: 0 };
  }

  const result = await sql.begin(async (tx: TransactionSql) => {
    await lockUserTree(tx, userId);
    const ownedRows = (await tx`
      SELECT note_id
      FROM app.notes
      WHERE user_id = ${userId}::uuid
        AND note_id = ANY(${requestedIds}::uuid[])
      FOR UPDATE
    `) as Array<{ note_id: string }>;
    const ownedIds = ownedRows.map((row) => String(row.note_id));
    const removal = await removeNoteRowsPermanently(tx, userId, ownedIds);
    return {
      noteIds: ownedIds,
      cleanupTaskId: removal.cleanupTaskId,
      objectKeys: removal.objectKeys,
    };
  });

  if (result.cleanupTaskId) {
    await processNoteDeletionCleanupTask(result.cleanupTaskId);
  }
  return result;
}

export async function permanentlyDeleteTrashRoot(
  userId: string,
  rootNoteId: string,
  reason: "manual" | "expiry" = "manual",
): Promise<PermanentDeleteResult | null> {
  const result = await sql.begin(async (tx: TransactionSql) => {
    await lockUserTree(tx, userId);
    const rows = await tx<Array<{ note_id: string; expired: boolean | null }>>`
      SELECT note_id, trash_expires_at <= NOW() AS expired
      FROM app.notes
      WHERE user_id = ${userId}::uuid
        AND deleted_at IS NOT NULL
        AND trash_root_id = ${rootNoteId}::uuid
      FOR UPDATE
    `;
    const root = rows.find(
      (row) => row.note_id.toLowerCase() === rootNoteId.toLowerCase(),
    );
    // a restore and a second move to Trash can renew the deadline after the worker's scan
    if (!root || (reason === "expiry" && !root.expired)) return null;
    const noteIds = rows.map((row) => row.note_id);
    const removal = await removeNoteRowsPermanently(tx, userId, noteIds);
    return {
      noteIds,
      cleanupTaskId: removal.cleanupTaskId,
      objectKeys: removal.objectKeys,
    };
  });

  if (!result) return null;
  if (result.cleanupTaskId) {
    await processNoteDeletionCleanupTask(result.cleanupTaskId);
  }
  return result;
}

export async function listTrashRoots(userId: string): Promise<TrashRoot[]> {
  const rows = (await sql`
    WITH RECURSIVE roots AS (
      SELECT n.note_id, n.title, n.is_folder, n.deleted_at, n.trash_expires_at,
             COUNT(bundle.note_id)::int AS item_count
      FROM app.notes n
      LEFT JOIN app.notes bundle
        ON bundle.user_id = n.user_id
        AND bundle.deleted_at IS NOT NULL
        AND bundle.trash_root_id = n.note_id
      WHERE n.user_id = ${userId}::uuid
        AND n.deleted_at IS NOT NULL
        AND n.trash_root_id = n.note_id
      GROUP BY n.note_id, n.title, n.is_folder, n.deleted_at, n.trash_expires_at
    ),
    ancestry AS (
      SELECT roots.note_id AS root_id,
             root_tree.parent_id,
             ARRAY[roots.title]::text[] AS path,
             ARRAY[roots.note_id]::uuid[] AS visited
      FROM roots
      LEFT JOIN app.tree_items root_tree
        ON root_tree.note_id = roots.note_id
        AND root_tree.user_id = ${userId}::uuid

      UNION ALL

      SELECT ancestry.root_id,
             parent_tree.parent_id,
             ARRAY[parent_note.title]::text[] || ancestry.path,
             ancestry.visited || parent_note.note_id
      FROM ancestry
      JOIN app.tree_items parent_tree
        ON parent_tree.note_id = ancestry.parent_id
        AND parent_tree.user_id = ${userId}::uuid
      JOIN app.notes parent_note
        ON parent_note.note_id = parent_tree.note_id
        AND parent_note.user_id = ${userId}::uuid
      WHERE NOT parent_note.note_id = ANY(ancestry.visited)
    )
    SELECT roots.*,
      (
        SELECT path
        FROM ancestry
        WHERE ancestry.root_id = roots.note_id
        ORDER BY cardinality(path) DESC
        LIMIT 1
      ) AS original_path
    FROM roots
    ORDER BY roots.deleted_at DESC
  `) as TrashRootRow[];

  return rows.map((row) => {
    const path = Array.isArray(row.original_path) ? row.original_path : [row.title];
    const itemCount = Number(row.item_count) || 1;
    return {
      id: String(row.note_id),
      title: row.title,
      isFolder: Boolean(row.is_folder),
      deletedAt: asIsoDate(row.deleted_at),
      purgeAt: asIsoDate(row.trash_expires_at),
      originalPath: path.slice(0, -1),
      descendantCount: Math.max(0, itemCount - 1),
    };
  });
}

export async function emptyTrash(userId: string): Promise<number> {
  const roots = (await sql`
    SELECT note_id
    FROM app.notes
    WHERE user_id = ${userId}::uuid
      AND deleted_at IS NOT NULL
      AND trash_root_id = note_id
    ORDER BY deleted_at ASC
  `) as Array<{ note_id: string }>;

  let deleted = 0;
  for (const root of roots) {
    const result = await permanentlyDeleteTrashRoot(userId, String(root.note_id));
    if (result) deleted += 1;
  }
  return deleted;
}

/** Worker entry point: finalise complete Trash bundles whose 30-day window elapsed. */
export async function purgeExpiredTrash(): Promise<number> {
  const limit = retentionBatchSize();
  const rows = (await sql`
    SELECT note_id, user_id
    FROM app.notes
    WHERE deleted_at IS NOT NULL
      AND trash_root_id = note_id
      AND trash_expires_at <= NOW()
    ORDER BY trash_expires_at ASC
    LIMIT ${limit}
  `) as Array<{ note_id: string; user_id: string }>;

  let purged = 0;
  for (const row of rows) {
    try {
      const result = await permanentlyDeleteTrashRoot(
        String(row.user_id),
        String(row.note_id),
        "expiry",
      );
      if (result) purged += 1;
    } catch (error) {
      logger.error("expired Trash purge failed", {
        userId: row.user_id,
        rootNoteId: row.note_id,
        error,
      });
    }
  }
  return purged;
}

// hide retained vectors if indexing raced Trash so they cannot crowd live
// notes out of search results. SQL remains the access-control boundary.
export async function reconcileTrashedVectorVisibility(): Promise<number> {
  const rows = (await sql`
    SELECT c.id
    FROM app.chunks c
    JOIN app.notes n ON n.note_id = c.document_id AND n.user_id = c.user_id
    WHERE n.deleted_at IS NOT NULL
    ORDER BY n.deleted_at DESC
    LIMIT ${retentionBatchSize() * 20}
  `) as Array<{ id: string }>;
  const chunkIds = uniqueStrings(rows.map((row) => row.id));
  if (chunkIds.length === 0) return 0;

  await setChunkVectorsSearchable(chunkIds, false);
  return chunkIds.length;
}

async function processNoteDeletionCleanupTask(taskId: string): Promise<boolean> {
  // Claim in one short statement. Idempotent external deletes run without a
  // database connection/lock; only the current lease holder can acknowledge.
  const [task] = await sql<CleanupTaskRow[]>`
    UPDATE app.note_deletion_cleanup_tasks
    SET lease_token = gen_random_uuid(), lease_expires_at = NOW() + INTERVAL '5 minutes'
    WHERE id = ${taskId}::uuid AND completed_at IS NULL
      AND (lease_expires_at IS NULL OR lease_expires_at <= NOW())
      AND (last_error IS NULL OR last_error NOT LIKE 'Cleanup requires review:%')
    RETURNING id, user_id, note_ids, chunk_ids, object_keys, object_prefixes, lease_token
  `;
  if (!task) return false;

  try {
    const prefixes = uniqueStrings(task.object_prefixes ?? []);
    if (prefixes.some((prefix) => !isSafeCleanupPrefix(task.user_id, prefix))) {
      throw new Error(
        "Cleanup requires review: broad or invalid storage prefix has no immutable deletion scope",
      );
    }
    const chunkIds = uniqueStrings(task.chunk_ids ?? []);
    if (chunkIds.length > 0) await deleteChunkVectors(chunkIds);
    const objectKeys = uniqueStrings(task.object_keys ?? [])
      .filter((key) => !isSharedImportedFileKey(key));
    if (objectKeys.length || prefixes.length || task.note_ids?.length) {
      const storage = getStorageProvider();
      // per-note marker prefixes also remove _metadata.json and extracted assets
      const markerPrefixes = uniqueStrings(task.note_ids ?? [])
        .map((noteId) => markerAssetPrefix(task.user_id, noteId));
      await runInChunks(objectKeys, (key) => storage.deleteObject(key));
      await runInChunks([...prefixes, ...markerPrefixes], (prefix) =>
        storage.deletePrefix(prefix),
      );
    }
    const removed = await sql`
      DELETE FROM app.note_deletion_cleanup_tasks
      WHERE id = ${task.id}::uuid AND lease_token = ${task.lease_token}::uuid
      RETURNING id
    `;
    return removed.length > 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await sql`
      UPDATE app.note_deletion_cleanup_tasks
      SET attempts = attempts + 1, last_error = ${message.slice(0, 4000)},
          updated_at = NOW(), lease_token = NULL, lease_expires_at = NULL
      WHERE id = ${task.id}::uuid AND lease_token = ${task.lease_token}::uuid
    `;
    logger.warn("note deletion cleanup deferred for retry", { taskId, error });
    return false;
  }
}

export interface VaultCleanupJob {
  id: string;
  type: string;
  input_s3_key: string | null;
}

function isVaultObjectKey(userId: string, key: string): boolean {
  return (
    key.startsWith(`vault-uploads/${userId}/`) ||
    key.startsWith(`exports/${userId}/`)
  );
}

/**
 * Clear Vault also owns raw zip uploads, export archives and intermediate
 * Vault objects that may not have reached a note row when cancellation
 * occurred. The scope is fixed at the clear: the job snapshot taken under its
 * lock plus the upload and export reservations that existed at clearedAt, so
 * a delayed retry can never reach an import or export started afterwards.
 */
export async function queueVaultStorageCleanup(
  userId: string,
  jobs: readonly VaultCleanupJob[],
  clearedAt = new Date(),
): Promise<boolean> {
  const vaultJobs = jobs.filter((job) => job.type === "vault-import");
  const prefixes = uniqueStrings(
    vaultJobs.map((job) => `vault/${userId}/${job.id}/`),
  );
  const uploadKeys = uniqueStrings(vaultJobs.map((job) => job.input_s3_key));
  if (
    prefixes.some((prefix) => !isSafeCleanupPrefix(userId, prefix)) ||
    uploadKeys.some((key) => !key.startsWith(`vault-uploads/${userId}/`))
  ) {
    throw new Error("Refusing to queue an invalid vault cleanup scope");
  }
  const taskId = await sql.begin(async (tx) => {
    await lockVaultArtifacts(tx);
    const archives = await tx<{ s3_key: string }[]>`
      SELECT s3_key FROM app.vault_artifacts
      WHERE user_id = ${userId}::uuid AND created_at <= ${clearedAt}
    `;
    // a key queued for deletion must never be handed back by a later signing retry
    await tx`
      UPDATE app.vault_artifacts SET is_current = false
      WHERE user_id = ${userId}::uuid AND kind = 'upload' AND created_at <= ${clearedAt}
    `;
    const archiveKeys = archives.map((row) => row.s3_key);
    if (archiveKeys.some((key) => !isVaultObjectKey(userId, key))) {
      throw new Error("Refusing to queue an invalid vault cleanup scope");
    }
    const keys = uniqueStrings([...archiveKeys, ...uploadKeys]);
    if (prefixes.length === 0 && keys.length === 0) return null;
    const [task] = await tx<{ id: string }[]>`
      INSERT INTO app.note_deletion_cleanup_tasks
        (user_id, object_prefixes, object_keys)
      VALUES (${userId}::uuid, ${prefixes}::text[], ${keys}::text[])
      RETURNING id
    `;
    return task?.id ?? null;
  });
  if (!taskId) return false;
  return !(await processNoteDeletionCleanupTask(String(taskId)));
}

/** Worker entry point: retry external cleanup left by permanent deletion. */
export async function processPendingNoteDeletionCleanup(): Promise<number> {
  const rows = (await sql`
    SELECT id
    FROM app.note_deletion_cleanup_tasks
    WHERE completed_at IS NULL
      AND (lease_expires_at IS NULL OR lease_expires_at <= NOW())
      AND (last_error IS NULL OR last_error NOT LIKE 'Cleanup requires review:%')
    ORDER BY created_at ASC
    LIMIT ${retentionBatchSize()}
  `) as Array<{ id: string }>;

  let completed = 0;
  for (const row of rows) {
    if (await processNoteDeletionCleanupTask(String(row.id))) completed += 1;
  }
  return completed;
}
