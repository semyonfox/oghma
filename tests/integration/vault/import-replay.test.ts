import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Zip, ZipDeflate, strToU8 } from "fflate";
import postgres from "postgres";
import { requireE2EDatabaseUrl } from "../helpers/env";

const mocks = vi.hoisted(() => ({
  objects: new Map<string, Buffer>(),
  replaceNoteEmbeddings: vi.fn(),
  extract: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/email", () => ({ sendVaultImportCompleteEmail: vi.fn() }));
vi.mock("@/lib/rag/indexing", async (original) => ({
  ...await original<typeof import("@/lib/rag/indexing")>(),
  replaceNoteEmbeddings: mocks.replaceNoteEmbeddings,
}));
vi.mock("@/lib/marker/serverless", () => ({ markerQueueEnabled: () => false, submitMarkerJob: vi.fn() }));
vi.mock("@/lib/marker/ocr", () => ({ extractWithMarker: mocks.extract }));
vi.mock("@/lib/storage/init", () => ({
  getStorageProvider: () => ({
    getObjectMeta: async (key: string) => ({ contentLength: mocks.objects.get(key)?.length }),
    getObjectStream: async (key: string, range: { start: number; endExclusive: number }) => ({
      body: Readable.from([mocks.objects.get(key)?.subarray(range.start, range.endExclusive)]),
    }),
    putObject: async (key: string, body: Buffer) => { mocks.objects.set(key, body); },
    deleteObject: async (key: string) => { mocks.objects.delete(key); },
    deletePrefix: async () => undefined,
  }),
}));

import appSql from "@/database/pgsql";
import { processVaultImport } from "@/lib/vault/import-worker";
import { undoVaultImport } from "@/lib/vault/undo-import";

const fixture = postgres(requireE2EDatabaseUrl(), { max: 2 });
const FILES = ["Week 1/a.md", "Week 1/b.md", "Week 1/slides.pdf", "Week 2/a.md", "Week 2/a.md", "photo.png"];
let userId: string;

function buildArchive(): Buffer {
  const chunks: Uint8Array[] = [];
  const zip = new Zip((error, data) => {
    if (error) throw error;
    chunks.push(data);
  });
  FILES.forEach((name, index) => {
    const entry = new ZipDeflate(name);
    zip.add(entry);
    entry.push(strToU8(`file ${index}`), true);
  });
  zip.end();
  return Buffer.concat(chunks);
}

type Message = Awaited<ReturnType<typeof upload>>;

async function confirmPreview({ jobId }: Message) {
  await fixture`UPDATE app.vault_import_plans SET confirmed_at = NOW() WHERE job_id = ${jobId}::uuid`;
  await fixture`UPDATE app.canvas_import_jobs SET status = 'queued' WHERE id = ${jobId}::uuid AND status = 'ready'`;
}

async function uploadAndConfirm(): Promise<Message> {
  const message = await upload();
  await processVaultImport(message);
  await confirmPreview(message);
  return message;
}

async function upload() {
  const s3Key = `vault-uploads/${userId}/${randomUUID()}/vault.zip`;
  mocks.objects.set(s3Key, buildArchive());
  const [job] = await fixture<{ id: string }[]>`
    INSERT INTO app.canvas_import_jobs (user_id, type, input_s3_key, status)
    VALUES (${userId}::uuid, 'vault-import', ${s3Key}, 'queued') RETURNING id
  `;
  return { jobId: job.id, userId, s3Key };
}

async function jobStatus(jobId: string): Promise<string> {
  const [job] = await fixture<{ status: string }[]>`
    SELECT status FROM app.canvas_import_jobs WHERE id = ${jobId}::uuid
  `;
  return job.status;
}

async function liveNotes() {
  return fixture<{ note_id: string; title: string; content: string; s3_key: string | null }[]>`
    SELECT note_id, title, content, s3_key FROM app.notes
    WHERE user_id = ${userId}::uuid AND NOT is_folder AND deleted_at IS NULL
    ORDER BY title, content
  `;
}

async function expectOneCopyOfEverything() {
  const notes = await liveNotes();
  expect(notes.map((note) => note.title)).toEqual([
    "a.md", "a.md", "a.md", "b.md", "photo.png", "slides.md", "slides.pdf",
  ]);
  for (const note of notes) {
    if (note.s3_key) expect(mocks.objects.has(note.s3_key)).toBe(true);
  }
  const stored = [...mocks.objects.keys()].filter((key) => key.startsWith("vault/"));
  expect(stored).toHaveLength(FILES.length);
}

beforeEach(async () => {
  userId = randomUUID();
  mocks.objects.clear();
  mocks.replaceNoteEmbeddings.mockReset().mockResolvedValue(1);
  mocks.extract.mockReset().mockResolvedValue({
    text: "# Extracted", chunks: ["Extracted"], images: {}, metadata: null, pageRange: null,
  });
  await fixture`
    INSERT INTO app.login (user_id, email, hashed_password)
    VALUES (${userId}::uuid, ${`${userId}@example.test`}, 'unused')
  `;
});

afterEach(async () => {
  await fixture`DELETE FROM app.canvas_import_jobs WHERE user_id = ${userId}::uuid`;
  await fixture`DELETE FROM app.login WHERE user_id = ${userId}::uuid`;
});

afterAll(async () => {
  await Promise.all([fixture.end(), appSql.end()]);
});

describe("interrupted vault import", () => {
  it("resumes a redelivered job while the stalled worker is still running", async () => {
    const message = await uploadAndConfirm();
    let release = () => {};
    const stalled = new Promise<number>((resolve) => { release = () => resolve(1); });
    let reachedStall = () => {};
    const stalling = new Promise<void>((resolve) => { reachedStall = resolve; });
    mocks.replaceNoteEmbeddings.mockImplementationOnce(() => { reachedStall(); return stalled; });

    const first = processVaultImport(message);
    await stalling;
    await processVaultImport(message);
    release();
    await first;

    expect(await jobStatus(message.jobId)).toBe("complete");
    await expectOneCopyOfEverything();
  });

  it("finishes a failed import when the same archive is uploaded again", async () => {
    mocks.extract.mockRejectedValueOnce(new Error("OCR down"));
    const failed = await uploadAndConfirm();
    await expect(processVaultImport(failed)).rejects.toThrow("Could not import 1 file");
    const before = await liveNotes();
    const edited = before.find((note) => note.title === "b.md");
    const trashed = before.find((note) => note.title === "photo.png");
    if (!edited || !trashed?.s3_key) throw new Error("expected both files from the first import");
    await fixture`UPDATE app.notes SET content = 'my edit', edited_at = NOW(), updated_at = NOW() WHERE note_id = ${edited.note_id}::uuid`;
    await fixture`UPDATE app.notes SET deleted_at = NOW() WHERE note_id = ${trashed.note_id}::uuid`;
    mocks.objects.delete(trashed.s3_key);

    const retry = await uploadAndConfirm();
    await processVaultImport(retry);

    expect(await jobStatus(retry.jobId)).toBe("complete");
    await expectOneCopyOfEverything();
    expect((await liveNotes()).find((note) => note.title === "b.md")).toMatchObject({
      note_id: edited.note_id,
      content: "my edit",
    });
  });

  it("adds nothing before the preview is confirmed, then nothing twice, and undoes the lot", async () => {
    const message = await upload();
    await processVaultImport(message);
    expect(await jobStatus(message.jobId)).toBe("ready");
    expect(await liveNotes()).toEqual([]);

    await confirmPreview(message);
    await processVaultImport(message);
    await expectOneCopyOfEverything();
    await processVaultImport(await uploadAndConfirm());
    await expectOneCopyOfEverything();

    const edited = (await liveNotes()).find((note) => note.title === "b.md");
    if (!edited) throw new Error("expected b.md");
    await fixture`UPDATE app.notes SET content = 'my edit', edited_at = NOW() WHERE note_id = ${edited.note_id}::uuid`;
    await expect(undoVaultImport(userId, message.jobId)).resolves.toEqual({ removed: 5, kept: 1 });

    expect(await liveNotes()).toMatchObject([{ note_id: edited.note_id, content: "my edit" }]);
    const folders = await fixture<{ title: string }[]>`
      SELECT title FROM app.notes WHERE user_id = ${userId}::uuid AND is_folder AND deleted_at IS NULL
    `;
    expect(folders).toEqual([{ title: "Week 1" }]);
  });

  it("leaves a job alone when the worker that started it recorded no entries", async () => {
    const message = await upload();
    await fixture`UPDATE app.canvas_import_jobs SET status = 'processing' WHERE id = ${message.jobId}::uuid`;

    await processVaultImport(message);

    expect(await jobStatus(message.jobId)).toBe("processing");
    expect(await liveNotes()).toEqual([]);
  });
});
