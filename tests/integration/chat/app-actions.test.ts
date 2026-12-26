import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import sql from "@/database/pgsql";
import { getAppAction } from "@/lib/chat/app-actions";
import { createNoteWithTree } from "@/lib/notes/storage/create-note";

vi.mock("@/lib/notes/storage/vector-visibility", () => ({ updateVectorVisibility: vi.fn() }));
vi.mock("@/lib/achievements/engine", () => ({ evaluateAchievements: vi.fn() }));

const userId = randomUUID();
const context = { userId, sessionId: randomUUID() };

async function add(title: string, isFolder: boolean, parentId: string | null = null) {
  const noteId = randomUUID();
  await createNoteWithTree({ noteId, userId, title, content: "", isFolder, parentId });
  return noteId;
}

async function library() {
  const rows = await sql<{ path: string }[]>`
    SELECT COALESCE(p.title, '') || '/' || n.title AS path
    FROM app.notes n JOIN app.tree_items ti ON ti.note_id = n.note_id
    LEFT JOIN app.notes p ON p.note_id = ti.parent_id
    WHERE n.user_id = ${userId}::uuid AND n.deleted_at IS NULL
  `;
  return rows.map((row) => row.path).sort();
}

const blocks = () => sql`
  SELECT id, title, starts_at, ends_at, completed, planned FROM app.time_blocks WHERE user_id = ${userId}::uuid ORDER BY starts_at
`;

function act(name: string) {
  const action = getAppAction(name);
  if (!action) throw new Error(`No action ${name}`);
  return action;
}

const shown = async (name: string, input: unknown, who = context): Promise<unknown> =>
  JSON.parse(JSON.stringify(await act(name).preview(who, input)));
const approve = async (name: string, input: unknown, who = context) =>
  act(name).approve(who, input, await shown(name, input, who));

describe("undoing what the assistant changed", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("e2e")) throw new Error("Disposable e2e database required");
    await sql`INSERT INTO app.login (user_id, email, hashed_password) VALUES (${userId}::uuid, ${`${userId}@example.test`}, 'not-a-password')`;
  });
  afterAll(async () => {
    await sql`DELETE FROM app.login WHERE user_id = ${userId}::uuid`;
    await sql.end();
  });

  it("puts sorted files back and leaves what the user moved since", async () => {
    const [inbox, databases] = [await add("Inbox", true), await add("Databases", true)];
    const [lab, notes, pdf] = [await add("Lab 1", false, inbox), await add("Notes", false, inbox), await add("scan.pdf", false)];
    const before = await library();
    const input = {
      files: [
        { id: lab, folderId: databases, newTitle: "Lab 1: joins" },
        { id: notes, newFolder: "Networks" },
        { id: pdf, newFolder: "Networks", newTitle: "Lecture 1" },
      ],
    };
    const { undo } = await approve("organiseFiles", input);
    expect(await library()).toEqual(["/Databases", "/Inbox", "/Networks", "Databases/Lab 1: joins", "Networks/Lecture 1.pdf", "Networks/Notes"]);
    expect(await act("organiseFiles").undo(context, undo)).toBe(0);
    expect(await library()).toEqual(before);

    const again = await approve("organiseFiles", { files: [{ id: lab, folderId: databases }, { id: notes, folderId: databases }] });
    await sql`UPDATE app.tree_items SET parent_id = NULL WHERE note_id = ${lab}::uuid`;
    expect(await act("organiseFiles").undo(context, again.undo)).toBe(1);
    expect(await library()).toEqual(["/Databases", "/Inbox", "/Lab 1", "/scan.pdf", "Inbox/Notes"]);
  });

  it("changes nothing when one of the moves is impossible", async () => {
    const [outer, file] = [await add("Outer", true), await add("Loose", false)];
    const inner = await add("Inner", true, outer);
    const before = await library();
    await expect(approve("organiseFiles", { files: [{ id: file, folderId: outer }, { id: outer, folderId: inner }] })).rejects.toThrow();
    expect(await library()).toEqual(before);
  });

  it("changes nothing once the files differ from the list", async () => {
    const [old, target] = [await add("Old labs", true), await add("Labs", true)];
    const [a, b] = [await add("lab a", false), await add("lab b", false)];
    const sort = { files: [{ id: a, folderId: target }, { id: b, folderId: target, newTitle: "Lab B" }] };
    const [trash, organise] = [await shown("trashFiles", { ids: [old] }), await shown("organiseFiles", sort)];

    await add("Added later", false, old);
    await sql`UPDATE app.notes SET title = 'My name' WHERE note_id = ${b}::uuid`;
    const before = await library();
    await expect(act("trashFiles").approve(context, { ids: [old] }, trash)).rejects.toThrow("changed");
    await expect(act("organiseFiles").approve(context, sort, organise)).rejects.toThrow("changed");
    expect(await library()).toEqual(before);

    const again = await shown("organiseFiles", sort);
    const both = await Promise.allSettled([1, 2].map(() => act("organiseFiles").approve(context, sort, again)));
    expect(both.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("brings back a trashed folder and a file trashed out of it", async () => {
    const folder = await add("Old", true);
    const [file] = [await add("Draft", false, folder), await add("Other", false, folder)];
    const before = await library();
    const { undo } = await approve("trashFiles", { ids: [file, folder] });
    expect(await library()).not.toContain("Old/Other");
    expect(await act("trashFiles").undo(context, undo)).toBe(0);
    expect(await library()).toEqual(before);
  });

  it("restores the timetable but keeps a block that was studied since", async () => {
    const [{ id: old }] = await sql<{ id: string }[]>`
      INSERT INTO app.time_blocks (user_id, title, starts_at, ends_at, planned)
      VALUES (${userId}::uuid, 'Old', '2030-01-07T10:00Z', '2030-01-07T11:00Z', true) RETURNING id
    `;
    const before = await blocks();
    const change = {
      add: [
        { title: "Joins", startsAt: "2030-01-08T10:00:00+00:00", endsAt: "2030-01-08T11:00:00+00:00" },
        { title: "Indexes", startsAt: "2030-01-09T10:00:00+00:00", endsAt: "2030-01-09T11:00:00+00:00" },
      ],
      remove: [old],
    };
    const first = await approve("changeTimetable", change);
    expect((await blocks()).map((block) => block.title)).toEqual(["Joins", "Indexes"]);
    expect(await act("changeTimetable").undo(context, first.undo)).toBe(0);
    expect(await blocks()).toEqual(before);

    const second = await approve("changeTimetable", change);
    await sql`UPDATE app.time_blocks SET completed = true WHERE user_id = ${userId}::uuid AND title = 'Joins'`;
    expect(await act("changeTimetable").undo(context, second.undo)).toBe(1);
    expect((await blocks()).map((block) => block.title)).toEqual(["Old", "Joins"]);
  });

  it("does not touch another account's files or blocks", async () => {
    const stranger = { userId: randomUUID(), sessionId: context.sessionId };
    const file = await add("Private", false);
    const [{ id: block }] = await sql<{ id: string }[]>`SELECT id FROM app.time_blocks WHERE user_id = ${userId}::uuid LIMIT 1`;
    const before = [await library(), await blocks()];
    await expect(act("organiseFiles").preview(stranger, { files: [{ id: file, newTitle: "Mine" }] })).rejects.toThrow("No such file");
    await expect(approve("organiseFiles", { files: [{ id: file, newTitle: "Mine" }] }, stranger)).rejects.toThrow();
    await expect(approve("trashFiles", { ids: [file] }, stranger)).rejects.toThrow();
    await expect(approve("changeTimetable", { remove: [block] }, stranger)).rejects.toThrow();
    await expect(approve("changeTimetable", { done: [block] }, stranger)).rejects.toThrow();
    expect([await library(), await blocks()]).toEqual(before);
  });
});
