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
  afterReading: vi.fn(),
  generateQuestion: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/email", () => ({ sendVaultImportCompleteEmail: vi.fn() }));
vi.mock("@/lib/rag/indexing", async (original) => ({
  ...await original<typeof import("@/lib/rag/indexing")>(),
  replaceNoteEmbeddings: mocks.replaceNoteEmbeddings,
}));
vi.mock("@/lib/quiz/generate", () => ({ generateQuestion: mocks.generateQuestion }));
vi.mock("@/lib/vault/zip-stream", async (original) => {
  const actual = await original<typeof import("@/lib/vault/zip-stream")>();
  return {
    ...actual,
    processVaultZipStream: async (...args: Parameters<typeof actual.processVaultZipStream>) => {
      const result = await actual.processVaultZipStream(...args);
      await mocks.afterReading();
      return result;
    },
  };
});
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

const OVER_LIMIT = 250 * 1024 * 1024 + 1;

function buildArchive(withFilm = false): Buffer {
  const chunks: Uint8Array[] = [];
  const zip = new Zip((error, data) => {
    if (error) throw error;
    chunks.push(data);
  });
  if (withFilm) {
    const film = new ZipDeflate("Week 1/film.mp4", { level: 1 });
    zip.add(film);
    const block = new Uint8Array(1024 * 1024);
    for (let left = OVER_LIMIT; left > 0; left -= block.length) {
      film.push(left > block.length ? block : block.subarray(0, left), left <= block.length);
    }
  }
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

async function uploadAndConfirm(withFilm = false): Promise<Message> {
  const message = await upload(withFilm);
  await processVaultImport(message);
  await confirmPreview(message);
  return message;
}

async function upload(withFilm = false) {
  const s3Key = `vault-uploads/${userId}/${randomUUID()}/vault.zip`;
  mocks.objects.set(s3Key, buildArchive(withFilm));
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
  mocks.afterReading.mockReset();
  mocks.generateQuestion.mockReset().mockResolvedValue({});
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

  it("lists a file over the size limit in the preview and the report, and a retry finishes the rest", async () => {
    const film = [{ name: "Week 1/film.mp4", size: OVER_LIMIT }];
    const report = async (jobId: string) => {
      const [row] = await fixture<{ status: string; total: number | null; files: number; tooLarge: unknown }[]>`
        SELECT job.status, job.expected_total AS total, jsonb_array_length(plan.plan->'files') AS files,
               plan.plan->'tooLarge' AS "tooLarge"
        FROM app.canvas_import_jobs job JOIN app.vault_import_plans plan ON plan.job_id = job.id
        WHERE job.id = ${jobId}::uuid
      `;
      return row;
    };
    const first = await upload(true);
    await processVaultImport(first);
    expect(await report(first.jobId)).toEqual({ status: "ready", total: null, files: FILES.length, tooLarge: film });
    expect(await liveNotes()).toEqual([]);

    await confirmPreview(first);
    mocks.extract.mockRejectedValueOnce(new Error("OCR down"));
    await expect(processVaultImport(first)).rejects.toThrow("Could not import 1 file");
    expect(await report(first.jobId)).toMatchObject({ status: "failed", tooLarge: film });

    const retry = await uploadAndConfirm(true);
    await processVaultImport(retry);
    expect(await report(retry.jobId)).toMatchObject({ status: "complete", total: FILES.length, tooLarge: film });
    await expectOneCopyOfEverything();
  }, 90_000);

  it.each(["preview", "import"])("stops when a cancel lands after the last file of the %s", async (stage) => {
    const message = stage === "preview" ? await upload() : await uploadAndConfirm();
    mocks.afterReading.mockImplementationOnce(() => fixture`
      UPDATE app.canvas_import_jobs SET cancel_requested_at = NOW() WHERE id = ${message.jobId}::uuid
    `);

    await processVaultImport(message);

    expect(await jobStatus(message.jobId)).toBe("cancelled");
  });

  it("asks for the quiz questions again when the worker dies while they are written", async () => {
    const message = await uploadAndConfirm();
    mocks.replaceNoteEmbeddings.mockImplementationOnce((noteId: string) => fixture`
      INSERT INTO app.chunks (id, document_id, user_id, text)
      VALUES (${randomUUID()}::uuid, ${noteId}::uuid, ${userId}::uuid, 'text')
    `);
    const dying = new Promise<void>((asked) => {
      mocks.generateQuestion.mockImplementation(() => { asked(); return new Promise(() => {}); });
    });
    void processVaultImport(message);
    await dying;

    mocks.generateQuestion.mockReset().mockResolvedValue({});
    vi.resetModules();
    const next = await import("@/lib/vault/import-worker");
    const { default: nextSql } = await import("@/database/pgsql");
    await next.processVaultImport(message);
    await nextSql.end();
    vi.resetModules();

    expect(mocks.generateQuestion).toHaveBeenCalled();
    expect(await jobStatus(message.jobId)).toBe("complete");
  });

  it("leaves a job alone when the worker that started it recorded no entries", async () => {
    const message = await upload();
    await fixture`UPDATE app.canvas_import_jobs SET status = 'processing' WHERE id = ${message.jobId}::uuid`;

    await processVaultImport(message);

    expect(await jobStatus(message.jobId)).toBe("processing");
    expect(await liveNotes()).toEqual([]);
  });
});
