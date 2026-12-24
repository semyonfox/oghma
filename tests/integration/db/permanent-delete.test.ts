import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { requireE2EDatabaseUrl } from "../helpers/env";
import appSql from "@/database/pgsql";
import { createNoteWithTree } from "@/lib/notes/storage/create-note";
import { moveSubtreeToTrash, permanentlyDeleteNotes } from "@/lib/notes/storage/note-lifecycle";
import { listNotesShowingTrash } from "@/lib/notes/storage/trash-images";

// external cleanup runs after commit and is retried by its own journal; this
// test is about the relational delete, which used to fail outright
vi.mock("@/lib/qdrant", () => ({
  deleteChunkVectors: vi.fn().mockResolvedValue(undefined),
  setChunkVectorsSearchable: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/storage/init", () => ({
  getStorageProvider: () => ({
    deleteObject: vi.fn().mockResolvedValue(undefined),
    deletePrefix: vi.fn().mockResolvedValue(undefined),
  }),
}));

const fixtureSql = postgres(requireE2EDatabaseUrl(), { max: 2 });
let userId: string;

async function create(title: string, isFolder: boolean, parentId: string | null = null) {
  const note = await createNoteWithTree({
    noteId: randomUUID(),
    userId,
    title,
    content: isFolder ? "" : "# Body",
    isFolder,
    parentId,
  });
  return note.noteId;
}

beforeEach(async () => {
  userId = randomUUID();
  await fixtureSql`
    INSERT INTO app.login (user_id, email, hashed_password, email_verified, is_active)
    VALUES (${userId}::uuid, ${`permanent-delete-${userId}@example.test`}, 'unused', true, true)
  `;
});

afterEach(async () => {
  await fixtureSql`DELETE FROM app.canvas_imports WHERE user_id = ${userId}::uuid`;
  await fixtureSql`DELETE FROM app.canvas_import_jobs WHERE user_id = ${userId}::uuid`;
  await fixtureSql`DELETE FROM app.note_deletion_cleanup_tasks WHERE user_id = ${userId}::uuid`;
  await fixtureSql`DELETE FROM app.tree_items WHERE user_id = ${userId}::uuid`;
  await fixtureSql`DELETE FROM app.notes WHERE user_id = ${userId}::uuid`;
  await fixtureSql`DELETE FROM app.login WHERE user_id = ${userId}::uuid`;
});

afterAll(async () => {
  await Promise.all([fixtureSql.end(), appSql.end()]);
});

describe("permanentlyDeleteNotes against the real schema", () => {
  // every statement in the delete transaction must name real columns: one bad
  // column made trash purge, empty trash and clear vault fail for every user
  it("removes a folder and its notes and detaches a later import that lived under it", async () => {
    const folder = await create("Week 1", true);
    const first = await create("Lecture 1", false, folder);
    const second = await create("Lecture 2", false, folder);
    const kept = await create("Kept note", false);

    const jobId = randomUUID();
    const importId = randomUUID();
    await fixtureSql`
      INSERT INTO app.canvas_import_jobs (id, user_id, type, status, course_ids)
      VALUES (${jobId}::uuid, ${userId}::uuid, 'canvas', 'complete', '["42"]')
    `;
    await fixtureSql`
      INSERT INTO app.canvas_imports (id, job_id, user_id, status, canvas_course_id, canvas_file_id,
        canvas_module_id, filename, mime_type, s3_prefix, note_id, parent_folder_id)
      VALUES (${importId}::uuid, ${jobId}::uuid, ${userId}::uuid, 'complete', 42, 4242, -1,
        'Kept.pdf', 'application/pdf', 'test', ${kept}::uuid, ${folder}::uuid)
    `;

    const result = await permanentlyDeleteNotes(userId, [folder, first, second]);

    expect([...result.noteIds].sort()).toEqual([folder, first, second].sort());
    const remaining = await fixtureSql<{ note_id: string }[]>`
      SELECT note_id FROM app.notes WHERE user_id = ${userId}::uuid
    `;
    expect(remaining.map((row) => row.note_id)).toEqual([kept]);
    const treeRows = await fixtureSql<{ note_id: string }[]>`
      SELECT note_id FROM app.tree_items WHERE user_id = ${userId}::uuid
    `;
    expect(treeRows.map((row) => row.note_id)).toEqual([kept]);
    const [importRow] = await fixtureSql<{ parent_folder_id: string | null }[]>`
      SELECT parent_folder_id FROM app.canvas_imports WHERE id = ${importId}::uuid
    `;
    expect(importRow.parent_folder_id).toBeNull();
  });

  it("ignores ids owned by another account", async () => {
    const mine = await create("Mine", false);
    const result = await permanentlyDeleteNotes(randomUUID(), [mine]);

    expect(result.noteIds).toEqual([]);
    const [row] = await fixtureSql`SELECT note_id FROM app.notes WHERE note_id = ${mine}::uuid`;
    expect(row).toBeDefined();
  });
});

describe("notes that show an image in Trash", () => {
  async function createImage(title: string, parentId: string | null = null) {
    const noteId = await create(title, false, parentId);
    const key = `notes/${noteId}/${randomUUID()}/${title}`;
    await fixtureSql`
      INSERT INTO app.attachments (note_id, user_id, filename, s3_key, mime_type)
      VALUES (${noteId}::uuid, ${userId}::uuid, ${title}, ${key}, 'image/png')
    `;
    return { noteId, key };
  }

  async function createShowing(title: string, ...keys: string[]) {
    const noteId = await create(title, false);
    // the editor escapes the ampersand when it saves
    const content = keys.map((key) => `![1.00](/api/upload?path=${encodeURIComponent(key)}\\&stream=1)`).join("\n\n");
    await fixtureSql`UPDATE app.notes SET content = ${content} WHERE note_id = ${noteId}::uuid`;
    return noteId;
  }

  const titles = async (rootId: string | null, owner = userId) =>
    (await listNotesShowingTrash(owner, rootId)).map((note) => note.title);

  it("names each live note once, for one bundle or for all of Trash", async () => {
    const folder = await create("Week 1", true);
    const inFolder = await createImage("diagram_1.png", folder);
    const loose = await createImage("photo.png");
    const kept = await createImage("kept.png");
    await createShowing("Both", inFolder.key, loose.key);
    await createShowing("Folder only", kept.key, inFolder.key, inFolder.key);
    await createShowing("Unaffected", kept.key);
    const trashedNote = await createShowing("Also in Trash", loose.key);
    for (const id of [folder, loose.noteId, trashedNote]) await moveSubtreeToTrash(userId, id);

    expect(await titles(folder)).toEqual(["Both", "Folder only"]);
    expect(await titles(loose.noteId)).toEqual(["Both"]);
    expect(await titles(trashedNote)).toEqual([]);
    expect(await titles(null)).toEqual(["Both", "Folder only"]);
  });

  it("does not look into another account's notes or Trash", async () => {
    const image = await createImage("photo.png");
    await createShowing("Mine", image.key);
    await moveSubtreeToTrash(userId, image.noteId);
    const otherId = randomUUID();
    await fixtureSql`
      INSERT INTO app.login (user_id, email, hashed_password)
      VALUES (${otherId}::uuid, ${`permanent-delete-${otherId}@example.test`}, 'unused')
    `;
    try {
      const copied = randomUUID();
      await createNoteWithTree({
        noteId: copied, userId: otherId, title: "Theirs", isFolder: false, parentId: null,
        content: `![](/api/upload?path=${encodeURIComponent(image.key)}&stream=1)`,
      });

      expect(await titles(image.noteId)).toEqual(["Mine"]);
      expect(await titles(image.noteId, otherId)).toEqual([]);
      expect(await titles(null, otherId)).toEqual([]);
    } finally {
      await fixtureSql`DELETE FROM app.login WHERE user_id = ${otherId}::uuid`;
    }
  });
});
