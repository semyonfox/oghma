import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import sql from "@/database/pgsql";
import {
  processDirectExtraction,
  recoverStuckDirectExtractions,
  type DirectExtractionMessage,
} from "@/lib/canvas/import-direct-extraction";

const mocks = vi.hoisted(() => ({ extract: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/queue")>()),
  enqueueCanvasJob: mocks.extract,
  enqueueMarkerDispatchJob: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/storage/init.ts", () => ({
  getStorageProvider: () => ({ getObjectAndMeta: async () => ({ buffer: Buffer.from("%PDF-1.4 scan") }) }),
}));

let userId: string;
let noteId: string;
let message: DirectExtractionMessage;

beforeEach(async () => {
  mocks.extract.mockClear();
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
