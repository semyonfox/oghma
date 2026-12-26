import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type postgres from "postgres";
import { z } from "zod";
import sql, { afterDatabaseCommit, afterDatabaseRollback, withDatabaseTransaction } from "@/database/pgsql";
import logger from "@/lib/logger";
import { evaluateAchievements } from "@/lib/achievements/engine";
import { assertValidTimeBlockSpan, pomodoroCountForRange } from "@/lib/calendar/time-blocks";
import { recordSessionCreatedNote } from "@/lib/chat/session";
import { insertNoteWithTree } from "@/lib/notes/storage/create-note";
import { lockUserTree } from "@/lib/notes/storage/lock-user-tree";
import { moveSubtreesToTrash, restoreTrashRoot, trashNotes } from "@/lib/notes/storage/note-lifecycle";
import { moveNoteInTransaction, TreeCycleError, TreeItemUnavailableError, TreeMoveConflictError, TreeParentError } from "@/lib/notes/storage/pg-tree";
import { visibleBlocks } from "@/lib/planner/visible-blocks";
import { enqueueNoteReindexJob } from "@/lib/queue";
import { getStorageProvider } from "@/lib/storage/init";
import { generateUUID } from "@/lib/utils/uuid";
import type { ActionPreview } from "./action-preview";

type Tx = postgres.TransactionSql;
interface Context {
  userId: string;
  sessionId: string;
}

/**
 * Everything the assistant can change in the app. `preview` is what the user
 * approves, `run` returns what `undo` needs, and `undo` leaves alone anything
 * the user has changed since, returning how many it left. Approving builds the
 * preview again in the same locked transaction and changes nothing if it
 * differs. Its fingerprint covers what the list leaves out, like the files
 * inside a folder.
 */
interface AppAction<Input, Undo> {
  description: string;
  input: z.ZodType<Input>;
  undoData: z.ZodType<Undo>;
  preview(context: Context, input: Input): Promise<ActionPreview>;
  run(context: Context, input: Input): Promise<{ undo: Undo; href?: string }>;
  undo(context: Context, data: Undo): Promise<number>;
}

const locked = <Result>(userId: string, work: () => Promise<Result>) =>
  withDatabaseTransaction(async (tx) => {
    await lockUserTree(tx, userId);
    return work();
  });

const action = <Input, Undo>(definition: AppAction<Input, Undo>) => ({
  description: definition.description,
  input: definition.input,
  preview: async (context: Context, input: unknown) =>
    locked(context.userId, () => definition.preview(context, definition.input.parse(input))),
  approve: async (context: Context, input: unknown, shown: unknown) =>
    locked(context.userId, async () => {
      const wanted = definition.input.parse(input);
      const now: unknown = JSON.parse(JSON.stringify(await definition.preview(context, wanted)));
      if (!isDeepStrictEqual(now, shown)) throw new Error("The list changed since it was shown");
      return definition.run(context, wanted);
    }),
  undo: async (context: Context, data: unknown) =>
    definition.undo(context, definition.undoData.parse(data)),
});

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const id = z.string().uuid();
const title = z.string().trim().min(1).max(500);

interface FileRow {
  id: string;
  title: string;
  isFolder: boolean;
  parentId: string | null;
  parentTitle: string | null;
  inside: number;
  contents: string | null;
}

async function loadFiles(userId: string, ids: string[]) {
  const rows = await sql<FileRow[]>`
    WITH RECURSIVE inside AS (
      SELECT parent_id AS root, note_id FROM app.tree_items WHERE user_id = ${userId}::uuid AND parent_id = ANY(${ids}::uuid[])
      UNION
      SELECT inside.root, c.note_id FROM app.tree_items c JOIN inside ON c.parent_id = inside.note_id WHERE c.user_id = ${userId}::uuid
    ), held AS (
      SELECT root, COUNT(*) FILTER (WHERE NOT i.is_folder)::int AS inside, md5(string_agg(i.note_id::text, ',' ORDER BY i.note_id)) AS contents
      FROM inside JOIN app.notes i USING (note_id)
      WHERE i.user_id = ${userId}::uuid AND i.deleted_at IS NULL
      GROUP BY root
    )
    SELECT n.note_id AS id, n.title, n.is_folder AS "isFolder", ti.parent_id AS "parentId", p.title AS "parentTitle",
      COALESCE(held.inside, 0) AS inside, held.contents
    FROM app.notes n
    LEFT JOIN app.tree_items ti ON ti.note_id = n.note_id AND ti.user_id = n.user_id
    LEFT JOIN app.notes p ON p.note_id = ti.parent_id AND p.user_id = n.user_id
    LEFT JOIN held ON held.root = n.note_id
    WHERE n.user_id = ${userId}::uuid AND n.note_id = ANY(${ids}::uuid[]) AND n.deleted_at IS NULL
    ORDER BY n.note_id
    FOR UPDATE OF n
  `;
  const files = new Map(rows.map((row) => [row.id, row]));
  const missing = ids.filter((value) => !files.has(value));
  if (missing.length) throw new Error(`No such file or folder: ${missing.slice(0, 5).join(", ")}. Use listFiles for current IDs.`);
  return files;
}

const fingerprint = (files: FileRow[]) =>
  createHash("sha256").update(JSON.stringify(files.map((file) => [file.id, file.title, file.parentId, file.contents]))).digest("hex");

const extension = (name: string) => name.match(/\.(?:pdf|md|docx?|pptx?|xlsx?|png|jpe?g)$/i)?.[0] ?? "";
const keepExtension = (from: string, to: string) => {
  const kept = extension(from);
  return kept && extension(to).toLowerCase() !== kept.toLowerCase() ? to + kept : to;
};

const organiseInput = z.object({
  files: z
    .array(
      z
        .object({
          id,
          folderId: id.nullable().optional().describe("existing folder to move into, null for the top level"),
          newFolder: title.optional().describe("name of a new folder to move into, shared by every file that names it"),
          newTitle: title.optional(),
        })
        .refine((file) => file.folderId === undefined || file.newFolder === undefined, "Use folderId or newFolder, not both")
        .refine((file) => file.folderId !== undefined || file.newFolder || file.newTitle, "Say where the file goes or its new title"),
    )
    .min(1)
    .max(100)
    .refine((files) => new Set(files.map((file) => file.id)).size === files.length, "List each file once"),
  newFoldersInside: id.optional().describe("existing folder the new folders go in. Leave out for the top level"),
});

const organiseFiles = action({
  description:
    "Move and rename files or folders, creating folders where needed. Put every change in one call so the user reviews it once. " +
    "Get IDs from listFiles. Moving a folder moves what is in it.",
  input: organiseInput,
  undoData: z.object({
    moves: z.array(z.object({ id, from: id.nullable(), to: id.nullable() })),
    renames: z.array(z.object({ id, from: z.string(), to: z.string() })),
    folders: z.array(id),
  }),
  async preview({ userId }, { files, newFoldersInside }) {
    const targets = files.flatMap((file) => file.folderId ?? []);
    const known = await loadFiles(userId, [...new Set([...files.map((file) => file.id), ...targets, ...(newFoldersInside ? [newFoldersInside] : [])])]);
    for (const target of [...targets, ...(newFoldersInside ? [newFoldersInside] : [])])
      if (!known.get(target)?.isFolder) throw new Error(`${target} is not a folder`);
    const groups = new Map<string, ActionPreview["groups"][number]>();
    let moved = 0;
    let renamed = 0;
    for (const file of files) {
      const current = known.get(file.id)!;
      const newTitle = file.newTitle && keepExtension(current.title, file.newTitle);
      const moves = file.newFolder !== undefined || (file.folderId !== undefined && file.folderId !== current.parentId);
      const renames = !!newTitle && newTitle !== current.title;
      if (!moves && !renames) continue;
      if (moves) moved += 1;
      if (renames) renamed += 1;
      const label = !moves
        ? "Rename"
        : file.newFolder ? `New folder: ${file.newFolder}` : file.folderId ? `To ${known.get(file.folderId)!.title}` : "To the top level";
      const group = groups.get(label) ?? { label, items: [] };
      group.items.push({
        text: renames ? `${current.title} → ${newTitle}` : current.title,
        ...(moves && current.parentTitle && { detail: `from ${current.parentTitle}` }),
      });
      groups.set(label, group);
    }
    if (!groups.size) throw new Error("Those files are already named and placed like that");
    const noun = files.some((file) => known.get(file.id)!.isFolder) ? "item" : "file";
    const parts = (move: string, name: string) =>
      [moved && `${move} ${count(moved, noun)}`, renamed && `${name} ${moved ? renamed : count(renamed, noun)}`].filter(Boolean).join(" and ");
    return {
      title: `${parts("Move", moved ? "rename" : "Rename")}?`,
      confirm: moved && renamed ? "Move and rename" : moved ? "Move" : "Rename",
      done: parts("Moved", moved ? "renamed" : "Renamed"),
      groups: [...groups.values()],
      fingerprint: fingerprint(files.map((file) => known.get(file.id)!)),
    };
  },
  async run({ userId }, { files, newFoldersInside }) {
    return sql.begin(async (tx) => {
      await lockUserTree(tx, userId);
      const undo = {
        moves: [] as { id: string; from: string | null; to: string | null }[],
        renames: [] as { id: string; from: string; to: string }[],
        folders: [] as string[],
      };
      const created = new Map<string, string>();
      for (const name of new Set(files.flatMap((file) => file.newFolder ?? []))) {
        const [existing] = await tx<{ id: string }[]>`
          SELECT n.note_id AS id FROM app.notes n
          JOIN app.tree_items ti ON ti.note_id = n.note_id AND ti.user_id = n.user_id
          WHERE n.user_id = ${userId}::uuid AND n.is_folder AND n.deleted_at IS NULL
            AND n.title = ${name} AND ti.parent_id IS NOT DISTINCT FROM ${newFoldersInside ?? null}::uuid
          LIMIT 1
        `;
        const folder = existing?.id ?? generateUUID();
        if (!existing) {
          await insertNoteWithTree(tx, { noteId: folder, userId, title: name, content: "", isFolder: true, parentId: newFoldersInside ?? null });
          undo.folders.push(folder);
        }
        created.set(name, folder);
      }
      for (const file of files) {
        const target = file.newFolder ? created.get(file.newFolder)! : file.folderId;
        if (target !== undefined) {
          const { oldParentId, newParentId } = await moveNoteInTransaction(tx, userId, file.id, target);
          if (oldParentId !== newParentId) undo.moves.push({ id: file.id, from: oldParentId, to: newParentId });
        }
        if (file.newTitle) undo.renames.push(...(await rename(tx, userId, file.id, file.newTitle)));
      }
      return { undo };
    });
  },
  async undo({ userId }, { moves, renames, folders }) {
    return sql.begin(async (tx) => {
      await lockUserTree(tx, userId);
      let left = 0;
      for (const move of moves.toReversed()) {
        try {
          await moveNoteInTransaction(tx, userId, move.id, move.from, move.to);
        } catch (error) {
          // raised before anything is written, so the transaction is still good
          if (![TreeMoveConflictError, TreeItemUnavailableError, TreeParentError, TreeCycleError].some((known) => error instanceof known)) throw error;
          left += 1;
        }
      }
      for (const { id: note, from, to } of renames.toReversed()) {
        const rows = await tx`
          UPDATE app.notes SET title = ${from}, updated_at = NOW()
          WHERE note_id = ${note}::uuid AND user_id = ${userId}::uuid AND title = ${to} AND deleted_at IS NULL
          RETURNING note_id
        `;
        if (!rows.length) left += 1;
      }
      for (const folder of folders) {
        const [used] = await tx`
          SELECT 1 FROM app.tree_items ti JOIN app.notes n ON n.note_id = ti.note_id
          WHERE ti.user_id = ${userId}::uuid AND ti.parent_id = ${folder}::uuid AND n.deleted_at IS NULL LIMIT 1
        `;
        if (!used) await trashNotes(tx, userId, folder, [folder]);
      }
      return left;
    });
  },
});

async function rename(tx: Tx, userId: string, noteId: string, wanted: string) {
  const [note] = await tx<{ title: string; is_folder: boolean }[]>`
    SELECT title, is_folder FROM app.notes
    WHERE note_id = ${noteId}::uuid AND user_id = ${userId}::uuid AND deleted_at IS NULL FOR UPDATE
  `;
  if (!note) throw new Error("File not found");
  const to = keepExtension(note.title, wanted);
  const renames = [{ id: noteId, from: note.title, to }];
  if (note.is_folder) {
    // a PDF and its extracted note show as one document only while they share the folder's name
    const pair = await tx<{ id: string; title: string }[]>`
      SELECT n.note_id AS id, n.title FROM app.notes n
      JOIN app.tree_items ti ON ti.note_id = n.note_id AND ti.user_id = n.user_id
      WHERE ti.user_id = ${userId}::uuid AND ti.parent_id = ${noteId}::uuid AND n.deleted_at IS NULL
        AND NOT n.is_folder AND n.title IN (${`${note.title}.pdf`}, ${`${note.title}.PDF`}, ${`${note.title}.md`})
    `;
    renames.push(...pair.map((row) => ({ id: row.id, from: row.title, to: to + row.title.slice(note.title.length) })));
  }
  for (const change of renames)
    await tx`UPDATE app.notes SET title = ${change.to}, updated_at = NOW() WHERE note_id = ${change.id}::uuid AND user_id = ${userId}::uuid`;
  return renames.filter((change) => change.from !== change.to);
}

const trashFiles = action({
  description: "Move files or folders to Trash, where they stay for a while. A folder takes everything in it. Only when the user asked to delete something.",
  input: z.object({ ids: z.array(id).min(1).max(100) }),
  undoData: z.object({ roots: z.array(id) }),
  async preview({ userId }, { ids }) {
    const files = await loadFiles(userId, [...new Set(ids)]);
    const items = [...files.values()].map((file) => ({
      text: file.title,
      ...(file.isFolder
        ? { detail: `folder with ${count(file.inside, "file")}` }
        : file.parentTitle && { detail: `in ${file.parentTitle}` }),
    }));
    const noun = [...files.values()].some((file) => file.isFolder) ? "item" : "file";
    return {
      title: `Move ${count(items.length, noun)} to Trash?`,
      confirm: "Move to Trash",
      done: `Moved ${count(items.length, noun)} to Trash`,
      danger: true,
      groups: [{ items }],
      fingerprint: fingerprint([...files.values()]),
    };
  },
  async run({ userId }, { ids }) {
    const moved = await moveSubtreesToTrash(userId, [...new Set(ids)]);
    return { undo: { roots: moved.map((bundle) => bundle.rootId) } };
  },
  async undo({ userId }, { roots }) {
    let left = 0;
    // a file trashed before its own folder can only go back once the folder has
    for (const root of roots.toReversed()) if (!(await restoreTrashRoot(userId, root))) left += 1;
    return left;
  },
});

const time = z.iso.datetime({ offset: true }).describe("ISO 8601 with the user's UTC offset");
const blockRow = z.object({
  id,
  assignment_id: id.nullable(),
  exam_id: id.nullable(),
  title: z.string().nullable(),
  starts_at: z.coerce.date(),
  ends_at: z.coerce.date(),
  pomodoro_count: z.number(),
  planned: z.boolean(),
  sessions: z.array(id),
});

const changeTimetable = action({
  description:
    "Add, remove or tick off study blocks on the calendar. Put the whole timetable in one call so the user reviews it once. " +
    "To move a block, remove it and add it again. Check getTimeBlocks for what is on and which times are free. NOT a note.",
  input: z
    .object({
      add: z
        .array(z.object({ title: title.max(200), startsAt: time, endsAt: time, deadlineId: id.optional().describe("assignment or exam from listDeadlines this is for") }))
        .max(80)
        .default([]),
      remove: z.array(id).max(80).default([]),
      done: z.array(id).max(80).default([]).describe("blocks the user says they finished"),
    })
    .refine((input) => input.add.length + input.remove.length + input.done.length > 0, "Nothing to change"),
  undoData: z.object({ added: z.array(id), removed: z.array(blockRow), done: z.array(id) }),
  async preview({ userId }, { add, remove, done }) {
    for (const block of add) assertValidTimeBlockSpan(new Date(block.startsAt), new Date(block.endsAt));
    await deadlineKinds(userId, add.flatMap((block) => block.deadlineId ?? []));
    const ids = [...new Set([...remove, ...done])];
    const existing = await sql<{ id: string; title: string; starts_at: Date; ends_at: Date; completed: boolean }[]>`
      SELECT tb.id, COALESCE(NULLIF(tb.title, ''), a.title, e.name, 'Study') AS title, tb.starts_at, tb.ends_at, tb.completed
      FROM app.time_blocks tb
      LEFT JOIN app.assignments a ON a.id = tb.assignment_id AND a.user_id = tb.user_id
      LEFT JOIN app.study_exams e ON e.id = tb.exam_id AND e.user_id = tb.user_id
      WHERE tb.user_id = ${userId}::uuid AND (tb.id = ANY(${ids}::uuid[]) OR (${visibleBlocks()}
        AND EXISTS (SELECT 1 FROM unnest(${add.map((block) => block.startsAt)}::timestamptz[], ${add.map((block) => block.endsAt)}::timestamptz[]) AS n(s, e)
          WHERE tb.starts_at < n.e AND tb.ends_at > n.s)))
      ORDER BY tb.starts_at, tb.id
      FOR UPDATE OF tb
    `;
    const byId = new Map(existing.map((block) => [block.id, block]));
    if (ids.some((value) => !byId.has(value))) throw new Error("No such study block. Use getTimeBlocks for current IDs.");
    if (remove.some((value) => byId.get(value)!.completed)) throw new Error("Finished study blocks can't be removed");
    const shown = (value: string) => {
      const block = byId.get(value)!;
      return { text: block.title, start: block.starts_at.toISOString(), end: block.ends_at.toISOString() };
    };
    const added = add
      .map((block) => ({ ...block, start: Date.parse(block.startsAt), end: Date.parse(block.endsAt) }))
      .sort((a, b) => a.start - b.start);
    const items = added.map((block) => {
      const clash =
        existing.find((other) => !remove.includes(other.id) && other.starts_at.getTime() < block.end && other.ends_at.getTime() > block.start) ??
        added.find((other) => other !== block && other.start < block.end && other.end > block.start);
      return {
        text: block.title,
        start: new Date(block.start).toISOString(),
        end: new Date(block.end).toISOString(),
        ...(clash && { detail: `Overlaps ${clash.title}, which stays` }),
      };
    });
    const groups = [
      { items },
      { label: "Remove", items: remove.map(shown) },
      { label: "Mark as done", items: done.map(shown) },
    ].filter((group) => group.items.length);
    const only = groups.length === 1;
    const n = (value: unknown[]) => count(value.length, "study block");
    const [heading, confirm, finished] =
      only && add.length ? [`Add ${n(add)}?`, "Add to calendar", `Added ${n(add)}`]
        : only && remove.length ? [`Remove ${n(remove)}?`, "Remove", `Removed ${n(remove)}`]
          : only ? [`Mark ${n(done)} as done?`, "Mark as done", `Marked ${n(done)} as done`]
            : ["Change your timetable?", "Change timetable", "Timetable changed"];
    return { title: heading, confirm, done: finished, ...(only && remove.length && { danger: true }), groups, href: "/calendar" };
  },
  async run({ userId }, { add, remove, done }) {
    const kinds = await deadlineKinds(userId, add.flatMap((block) => block.deadlineId ?? []));
    const undo = await sql.begin(async (tx) => {
      const removed = await tx`
        SELECT id, assignment_id, exam_id, title, starts_at, ends_at, pomodoro_count, planned,
          ARRAY(SELECT s.id FROM app.pomodoro_sessions s WHERE s.time_block_id = tb.id) AS sessions
        FROM app.time_blocks tb
        WHERE user_id = ${userId}::uuid AND id = ANY(${remove}::uuid[]) AND NOT completed FOR UPDATE
      `;
      if (removed.length !== new Set(remove).size) throw new Error("The timetable changed");
      await tx`DELETE FROM app.time_blocks WHERE user_id = ${userId}::uuid AND id = ANY(${remove}::uuid[])`;
      const rows = add.map((block) => {
        const starts_at = new Date(block.startsAt);
        const ends_at = new Date(block.endsAt);
        assertValidTimeBlockSpan(starts_at, ends_at);
        const exam = block.deadlineId && kinds.get(block.deadlineId) === "exam";
        return {
          id: generateUUID(), user_id: userId, title: block.title, starts_at, ends_at,
          assignment_id: exam ? null : (block.deadlineId ?? null), exam_id: exam ? block.deadlineId! : null,
          pomodoro_count: pomodoroCountForRange(starts_at, ends_at),
        };
      });
      if (rows.length) await tx`INSERT INTO app.time_blocks ${tx(rows)}`;
      const ticked = await tx<{ id: string }[]>`
        UPDATE app.time_blocks SET completed = true, updated_at = NOW()
        WHERE user_id = ${userId}::uuid AND id = ANY(${done}::uuid[]) AND NOT completed RETURNING id
      `;
      return { added: rows.map((row) => row.id), removed: z.array(blockRow).parse(removed), done: ticked.map((row) => row.id) };
    });
    if (add.length) await afterDatabaseCommit(() => evaluateAchievements(userId, "planning"));
    return { undo };
  },
  async undo({ userId }, { added, removed, done }) {
    return sql.begin(async (tx) => {
      await tx`DELETE FROM app.time_blocks WHERE user_id = ${userId}::uuid AND id = ANY(${added}::uuid[]) AND NOT completed`;
      const [kept] = await tx<{ total: number }[]>`
        SELECT COUNT(*)::int AS total FROM app.time_blocks WHERE user_id = ${userId}::uuid AND id = ANY(${added}::uuid[])
      `;
      for (const { sessions, ...block } of removed) {
        await tx`
          INSERT INTO app.time_blocks (id, user_id, title, starts_at, ends_at, pomodoro_count, planned, assignment_id, exam_id)
          VALUES (${block.id}::uuid, ${userId}::uuid, ${block.title}, ${block.starts_at}, ${block.ends_at}, ${block.pomodoro_count}, ${block.planned},
            (SELECT id FROM app.assignments WHERE id = ${block.assignment_id}::uuid AND user_id = ${userId}::uuid),
            (SELECT id FROM app.study_exams WHERE id = ${block.exam_id}::uuid AND user_id = ${userId}::uuid))
          ON CONFLICT (id) DO NOTHING
        `;
        await tx`UPDATE app.pomodoro_sessions SET time_block_id = ${block.id}::uuid WHERE user_id = ${userId}::uuid AND id = ANY(${sessions}::uuid[]) AND time_block_id IS NULL`;
      }
      await tx`UPDATE app.time_blocks SET completed = false, updated_at = NOW() WHERE user_id = ${userId}::uuid AND id = ANY(${done}::uuid[])`;
      return kept.total;
    });
  },
});

async function deadlineKinds(userId: string, ids: string[]) {
  if (!ids.length) return new Map<string, "task" | "exam">();
  const rows = await sql<{ id: string; kind: "task" | "exam" }[]>`
    SELECT id, 'task' AS kind FROM app.assignments WHERE user_id = ${userId}::uuid AND id = ANY(${ids}::uuid[])
    UNION ALL
    SELECT id, 'exam' FROM app.study_exams WHERE user_id = ${userId}::uuid AND id = ANY(${ids}::uuid[])
  `;
  const kinds = new Map(rows.map((row) => [row.id, row.kind]));
  if (ids.some((value) => !kinds.has(value))) throw new Error("No such assignment or exam. Use listDeadlines for current IDs.");
  return kinds;
}

const addDeadlines = action({
  description:
    "Add exams or the user's own tasks with a due date. Canvas assignments are already there, so check listDeadlines first. Never guess a date or time: ask.",
  input: z.object({
    items: z
      .array(z.object({ kind: z.enum(["exam", "task"]), title: title.max(160), at: time, course: z.string().trim().min(1).max(200).optional().describe("course name as listDeadlines shows it") }))
      .min(1)
      .max(20),
  }),
  undoData: z.object({ exams: z.array(id), tasks: z.array(id) }),
  async preview(_context, { items }) {
    for (const item of items) {
      const at = Date.parse(item.at);
      if (at < Date.now()) throw new Error(`${item.title} is in the past`);
      if (at > Date.now() + 3650 * 86_400_000) throw new Error(`${item.title} is more than ten years away`);
    }
    const exams = items.filter((item) => item.kind === "exam").length;
    const noun = exams === items.length ? "exam" : exams === 0 ? "task" : "deadline";
    return {
      title: `Add ${count(items.length, noun)}?`,
      confirm: "Add to calendar",
      done: `Added ${count(items.length, noun)}`,
      href: "/calendar",
      groups: [{
        items: items
          .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))
          .map((item) => ({ text: item.title, start: new Date(item.at).toISOString(), ...(item.course && item.course !== item.title && { detail: item.course }) })),
      }],
    };
  },
  async run({ userId }, { items }) {
    const undo = await sql.begin(async (tx) => {
      const added = { exams: [] as string[], tasks: [] as string[] };
      for (const item of items) {
        if (item.kind === "exam") {
          const [exam] = await tx<{ id: string }[]>`
            INSERT INTO app.study_exams (user_id, name, exam_at, canvas_course_id)
            VALUES (${userId}::uuid, ${item.title}, ${item.at}::timestamptz,
              (SELECT canvas_course_id FROM app.assignments
               WHERE user_id = ${userId}::uuid AND course_name = ${item.course ?? null} AND canvas_course_id IS NOT NULL LIMIT 1))
            RETURNING id
          `;
          added.exams.push(exam.id);
        } else {
          const [task] = await tx<{ id: string }[]>`
            INSERT INTO app.assignments (user_id, title, course_name, due_at, source, assignment_type, status)
            VALUES (${userId}::uuid, ${item.title}, ${item.course ?? null}, ${item.at}::timestamptz, 'manual', 'manual', 'upcoming')
            RETURNING id
          `;
          added.tasks.push(task.id);
        }
      }
      return added;
    });
    return { undo };
  },
  async undo({ userId }, { exams, tasks }) {
    await sql.begin(async (tx) => {
      await tx`DELETE FROM app.study_exams WHERE user_id = ${userId}::uuid AND id = ANY(${exams}::uuid[])`;
      await tx`DELETE FROM app.assignments WHERE user_id = ${userId}::uuid AND source = 'manual' AND id = ANY(${tasks}::uuid[])`;
    });
    return 0;
  },
});

function inferNoteTitle(content: string): string {
  const line = content.match(/^#\s+(.+)$/m)?.[1]?.trim() || content.split("\n").map((value) => value.trim()).find(Boolean);
  return line?.slice(0, 120) ?? "AI Note";
}

const makeMDNote = action({
  description: "Save a new Markdown note. parentID puts it in a folder. Only for written content, never for study blocks or deadlines.",
  input: z.object({ text: z.string().trim().min(1).max(200_000), parentID: id.nullable().optional(), title: title.optional() }),
  undoData: z.object({ noteId: id }),
  async preview({ userId }, { text, parentID, title: wanted }) {
    const folder = parentID ? (await loadFiles(userId, [parentID])).get(parentID) : null;
    if (folder && !folder.isFolder) throw new Error("parentID must be a folder");
    return {
      title: "Save this note?",
      confirm: "Save note",
      done: "Note saved",
      body: text,
      groups: [{ items: [{ text: wanted ?? inferNoteTitle(text), ...(folder && { detail: `in ${folder.title}` }) }] }],
    };
  },
  async run({ userId, sessionId }, { text, parentID, title: wanted }) {
    const folder = parentID ? (await loadFiles(userId, [parentID])).get(parentID) : null;
    const noteTitle = wanted ?? inferNoteTitle(text);
    const markdown = text.startsWith("#") || text.startsWith("---") ? text : `# ${noteTitle}\n\n${text}`;
    const fileName = `${noteTitle}.md`.replace(/^\.+/, "").replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.{2,}/g, ".").slice(0, 255);
    const bytes = Buffer.from(markdown, "utf-8");
    const noteId = generateUUID();
    const s3Key = `notes/${noteId}/${fileName}`;
    const storage = getStorageProvider();
    await storage.putObject(s3Key, bytes, { contentType: "text/markdown" });
    afterDatabaseRollback(() => storage.deleteObject(s3Key));
    await sql.begin(async (tx) => {
      await insertNoteWithTree(tx, { noteId, userId, title: noteTitle, content: markdown, isFolder: false, parentId: parentID ?? null, s3Key });
      await tx`
        INSERT INTO app.attachments (id, note_id, user_id, filename, s3_key, mime_type, file_size)
        VALUES (${generateUUID()}::uuid, ${noteId}::uuid, ${userId}::uuid, ${fileName}, ${s3Key}, 'text/markdown', ${bytes.length})
      `;
    });
    await afterDatabaseCommit(async () => {
      try {
        await enqueueNoteReindexJob(noteId, userId);
      } catch (error) {
        logger.error("note reindex enqueue failed", { noteId, error });
      }
    });
    await recordSessionCreatedNote(sessionId, { id: noteId, title: noteTitle }, folder ? { id: folder.id, title: folder.title } : null);
    return { undo: { noteId }, href: `/notes/${noteId}` };
  },
  async undo({ userId }, { noteId }) {
    return (await moveSubtreesToTrash(userId, [noteId])).length ? 0 : 1;
  },
});

const appActions = { makeMDNote, organiseFiles, trashFiles, changeTimetable, addDeadlines };
export type AppActionName = keyof typeof appActions;

export const appActionNames = Object.keys(appActions) as AppActionName[];
export function getAppAction(name: string) {
  return Object.hasOwn(appActions, name) ? appActions[name as AppActionName] : null;
}
