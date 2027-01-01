import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import sql from "@/database/pgsql";
import {
  processDirectExtraction,
  recoverStuckDirectExtractions,
  type DirectExtractionMessage,
} from "@/lib/canvas/import-direct-extraction";
import { dispatchMarkerJob } from "@/lib/marker/dispatch";
import { recoverLateResults, retryFailedExtraction } from "@/lib/marker/retry";

const mocks = vi.hoisted(() => ({
  extract: vi.fn().mockResolvedValue(undefined),
  dispatch: vi.fn().mockResolvedValue(undefined),
  results: new Set<string>(),
}));
vi.mock("@/lib/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/queue")>()),
  enqueueCanvasJob: mocks.extract,
  enqueueMarkerDispatchJob: mocks.dispatch,
  enqueueMarkerCompletionJob: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/storage/init.ts", () => ({
  getStorageProvider: () => ({
    getObjectAndMeta: async () => ({ buffer: Buffer.from("%PDF-1.4 scan") }),
    getObjectMeta: async (key: string) => (mocks.results.has(key) ? { contentLength: 10 } : undefined),
  }),
}));

let userId: string;
let noteId: string;
let message: DirectExtractionMessage;

beforeEach(async () => {
  mocks.extract.mockClear();
  mocks.dispatch.mockClear();
  mocks.results.clear();
  vi.stubEnv("MARKER_OCR_ENABLED", "true");
  vi.stubEnv("MARKER_SERVERLESS_DISPATCH_ENABLED", "true");
  vi.stubEnv("MARKER_PROCESS_ALL_PDFS", "true");
  vi.stubEnv("MARKER_SERVERLESS_PROVIDER", "vast");
  vi.stubEnv("VAST_MARKER_ENDPOINT_NAME", "test");
  vi.stubEnv("VAST_MARKER_ENDPOINT_API_KEY", "test");
  vi.stubEnv("STORAGE_PUBLIC_ENDPOINT", "https://storage.example.test");
  userId = randomUUID();
  noteId = randomUUID();
  const s3Key = `notes/${noteId}/scan.pdf`;
  message = { noteId, userId, s3Key, mimeType: "application/pdf", filename: "scan.pdf" };
  await sql`INSERT INTO app.login (user_id, email, hashed_password)
    VALUES (${userId}::uuid, ${`${userId}@example.test`}, 'unused')`;
  await sql`INSERT INTO app.notes (note_id, user_id, title, content, s3_key)
    VALUES (${noteId}::uuid, ${userId}::uuid, 'scan.pdf', '', ${s3Key})`;
  await sql`INSERT INTO app.tree_items (user_id, note_id) VALUES (${userId}::uuid, ${noteId}::uuid)`;
  await sql`INSERT INTO app.ingestion_jobs (note_id, user_id, s3_key, mime_type, status)
    VALUES (${noteId}::uuid, ${userId}::uuid, ${s3Key}, 'application/pdf', 'pending')`;
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await sql`DELETE FROM app.marker_jobs WHERE user_id = ${userId}::uuid`;
  await sql`DELETE FROM app.ingestion_jobs WHERE user_id = ${userId}::uuid`;
  await sql`DELETE FROM app.login WHERE user_id = ${userId}::uuid`;
});
afterAll(() => sql.end());

const status = async () =>
  (await sql<{ status: string }[]>`SELECT status FROM app.ingestion_jobs WHERE note_id = ${noteId}::uuid`)[0]?.status;

async function recoverAfterHalfAnHour() {
  await sql`UPDATE app.ingestion_jobs SET updated_at = NOW() - INTERVAL '31 minutes' WHERE note_id = ${noteId}::uuid`;
  await recoverStuckDirectExtractions();
  const requeued = mocks.extract.mock.calls.some(([, payload]) => payload.noteId === noteId);
  mocks.extract.mockClear();
  if (requeued) await processDirectExtraction(message);
}

it("leaves an upload alone while its Marker job is running", async () => {
  await processDirectExtraction(message);
  expect(await status()).toBe("pending");
  // the queue delivers the same upload again while Marker works on it
  await processDirectExtraction(message);

  await recoverAfterHalfAnHour();
  await recoverAfterHalfAnHour();

  // Marker completion publishes only into a row in one of these states
  expect(["pending", "processing"]).toContain(await status());
});

it("still requeues an upload whose worker died without a Marker job", async () => {
  await sql`UPDATE app.ingestion_jobs SET status = 'processing' WHERE note_id = ${noteId}::uuid`;
  await sql`UPDATE app.ingestion_jobs SET updated_at = NOW() - INTERVAL '31 minutes' WHERE note_id = ${noteId}::uuid`;

  await recoverStuckDirectExtractions();

  expect(mocks.extract).toHaveBeenCalledWith("extract", expect.objectContaining({ noteId }), expect.anything());
});

type Conversion = { callback_id: string; result_key: string; status: string };
const noteIds = async () =>
  (await sql<{ note_id: string }[]>`SELECT note_id FROM app.notes WHERE user_id = ${userId}::uuid ORDER BY note_id`)
    .map((note) => note.note_id);
const conversions = () => sql<Conversion[]>`
  SELECT callback_id, result_key, status FROM app.marker_jobs WHERE note_id = ${noteId}::uuid ORDER BY created_at`;

async function failConversion(): Promise<Conversion> {
  await processDirectExtraction(message);
  await sql`UPDATE app.marker_jobs SET status = 'failed', result_url_expires_at = NOW() + INTERVAL '30 minutes'
    WHERE note_id = ${noteId}::uuid`;
  await sql`UPDATE app.ingestion_jobs SET status = 'failed', error = 'Vast worker transport failed'
    WHERE note_id = ${noteId}::uuid`;
  mocks.extract.mockClear();
  mocks.dispatch.mockClear();
  return (await conversions())[0];
}

it("starts one job for two presses, on the same note", async () => {
  await failConversion();
  const before = await noteIds();
  const outcomes = await Promise.all([retryFailedExtraction(noteId, userId), retryFailedExtraction(noteId, userId)]);
  expect(outcomes.sort()).toEqual(["active", "queued"]);
  expect(mocks.extract).toHaveBeenCalledExactlyOnceWith("extract", expect.objectContaining(message));

  await processDirectExtraction(message);
  expect((await conversions()).map((job) => job.status)).toEqual(["failed", "dispatch_queued"]);
  expect(await noteIds()).toEqual(before);
});

it("does not retry another student's file, or one that can never convert", async () => {
  await failConversion();
  expect(await retryFailedExtraction(noteId, randomUUID())).toBe("unavailable");
  await sql`UPDATE app.ingestion_jobs SET error = 'Failed to load document (PDFium: Incorrect password error).'
    WHERE note_id = ${noteId}::uuid`;
  expect(await retryFailedExtraction(noteId, userId)).toBe("unavailable");
  expect(mocks.extract).not.toHaveBeenCalled();
  expect(await status()).toBe("failed");
});

it("uses a late result when nobody pressed Try again", async () => {
  const failed = await failConversion();
  await recoverLateResults(50);
  expect(await status()).toBe("failed");

  mocks.results.add(failed.result_key);
  await recoverLateResults(50);
  expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith(failed.callback_id);
  expect(await status()).toBe("pending");
  await dispatchMarkerJob(failed.callback_id);
  expect((await conversions()).map((job) => job.status)).toEqual(["completion_queued"]);
});

it("ignores a late result once Try again has started a new conversion", async () => {
  const failed = await failConversion();
  await retryFailedExtraction(noteId, userId);
  mocks.results.add(failed.result_key);
  await recoverLateResults(50);
  await processDirectExtraction(message);
  await recoverLateResults(50);

  const jobs = await conversions();
  expect(jobs.map((job) => job.status)).toEqual(["failed", "dispatch_queued"]);
  expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith(jobs[1].callback_id);
});

it("does not pay again when the result is already there", async () => {
  const failed = await failConversion();
  mocks.results.add(failed.result_key);
  expect(await retryFailedExtraction(noteId, userId)).toBe("queued");
  expect(mocks.extract).not.toHaveBeenCalled();
  expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith(failed.callback_id);
});
