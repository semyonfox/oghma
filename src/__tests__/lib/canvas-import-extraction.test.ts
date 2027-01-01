import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Execution fencing is exercised with real PostgreSQL in the integration
// contract. These tests isolate the existing extraction/result behaviour.
vi.mock("@/lib/canvas/execution", async (original) => ({
  ...await original<typeof import("@/lib/canvas/execution")>(),
  withCanvasExecution: (_owner: unknown, work: () => Promise<unknown>) => work(),
  withCanvasMarkerPublication: (_owner: unknown, work: () => Promise<unknown>) => work(),
}));
vi.mock("@/lib/queue", () => ({
  enqueueCanvasJob: vi.fn().mockResolvedValue(undefined),
  enqueueExtractRetryJob: vi.fn().mockResolvedValue(undefined),
  getCanvasQueueAttemptLimit: () => 3,
  getMarkerCompletionAttemptLimit: () => 3,
}));
import { enqueueExtractRetryJob } from "@/lib/queue";

vi.mock("@/lib/canvas/credentials", () => ({ markCanvasTokenInvalid: vi.fn() }));
const sqlMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown[]>>());
vi.mock("@/database/pgsql", () => {
  sqlMock.mockResolvedValue([]);
  Object.assign(sqlMock, { begin: vi.fn(
    async (callback: (tx: typeof sqlMock) => unknown) => callback(sqlMock),
  ) });
  return { default: sqlMock,
    withDatabaseTransaction: (work: (tx: typeof sqlMock) => Promise<unknown>) => work(sqlMock),
    afterDatabaseCommit: (effect: () => Promise<void>) => effect(),
    afterDatabaseRollback: () => undefined,
  };
});

vi.mock("@/lib/storage/init.ts", () => ({
  getStorageProvider: vi.fn(),
}));

vi.mock("@/lib/cache", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/cache")>(),
  cacheInvalidate: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/canvas/import-embedding", () => ({
  processRagPipeline: vi.fn(),
}));

vi.mock("@/lib/marker/output.ts", async (original) => ({
  ...await original<typeof import("@/lib/marker/output")>(),
  normalizeMarkerMarkdown: vi.fn((markdown: string) => markdown.trim()),
}));

vi.mock("@/lib/marker/ocr.ts", () => ({
  splitMarkdownToChunks: vi.fn(() => ["chunk-1"]),
}));

vi.mock("@/lib/notes/storage/create-note.ts", () => ({
  createNoteWithTree: vi.fn().mockResolvedValue({}),
}));

vi.mock("@/lib/notes/extraction-bundle.ts", () => ({
  findOrCreateExtractionBundle: vi.fn().mockResolvedValue("bundle-123"),
}));

vi.mock("@/lib/canvas/client", () => ({
  CanvasClient: vi.fn(),
  MAX_CANVAS_FILE_BYTES: 50 * 1024 * 1024,
}));

vi.mock("@/lib/canvas/async-limiter", () => ({
  createAsyncLimiter: vi.fn(
    () => async (task: () => Promise<unknown>) => task(),
  ),
}));

vi.mock("@/lib/canvas/import-metrics", () => ({
  parseEnvConcurrency: vi.fn(() => 1),
}));

vi.mock("@/lib/canvas/import-scheduler.ts", () => ({
  dispatchFairCanvasFiles: vi.fn().mockResolvedValue(0),
}));

vi.mock("@/lib/canvas/extraction-retry.ts", () => ({
  MAX_EXTRACTION_RETRIES: 4,
  enqueueExtractionRetry: vi.fn().mockResolvedValue({ delaySeconds: 30 }),
  stageCanvasExtractionRetry: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/crypto.ts", () => ({
  decrypt: vi.fn(),
}));

vi.mock("@/lib/logger.ts", () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import sql from "@/database/pgsql";
import { enqueueCanvasJob } from "@/lib/queue";
import logger from "@/lib/logger";
import { StoreS3 } from "@/lib/storage/s3";
import { getStorageProvider } from "@/lib/storage/init";
import { processRagPipeline } from "@/lib/canvas/import-embedding";
import { CanvasClient } from "@/lib/canvas/client";
import {
  fetchResource,
  processCanvasFile,
  processCanvasExtract,
  recoverPendingCanvasExtracts,
} from "@/lib/canvas/import-extraction";
import { runFileImportWithGuard } from "@/lib/canvas/import-file";
import { processDirectExtraction, processExtractionRetry, recoverPendingExtractionRetries, recoverStuckDirectExtractions } from "@/lib/canvas/import-direct-extraction";
import { processMarkerComplete } from "@/lib/canvas/import-marker-complete";

function queryText(call: readonly unknown[]): string {
  const template = call[0];
  return Array.isArray(template) ? template.join("") : "";
}

describe("fetchResource", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("records an actual Canvas restriction without turning it into a failed request", async () => {
    await expect(
      fetchResource(
        async () => ({
          data: null,
          forbidden: true,
          error: "Access restricted by lecturer",
        }),
        "9007199254740993",
        "11111111-1111-4111-8111-111111111111",
        "Course",
        "files",
        "22222222-2222-4222-8222-222222222222",
      ),
    ).resolves.toEqual({ data: null, forbidden: true });
  });

  it.each(["404", "410", "503"])("records an unavailable section after HTTP %s without aborting discovery", async (status) => {
    await expect(fetchResource(async () => ({ data: null, forbidden: false, error: `Canvas API error: ${status}` }),
      "42", "11111111-1111-4111-8111-111111111111", "Databases", "modules", "22222222-2222-4222-8222-222222222222"))
      .resolves.toEqual({ data: null, forbidden: false });
    const call = vi.mocked(sql).mock.calls.at(-1);
    expect(call).toContain("Databases / modules (course 42)");
    expect(call).toContain("error");
    expect(queryText(call ?? [])).toContain("ON CONFLICT (user_id, canvas_file_id)");
  });

  it("records a missing file by its real ID and name so only that file can be retried", async () => {
    await fetchResource(async () => ({ data: null, forbidden: false, error: "Canvas API error: 404" }),
      "42", "11111111-1111-4111-8111-111111111111", "Databases", "module file 7", "22222222-2222-4222-8222-222222222222",
      { id: "7", moduleId: "8", filename: "BTrees.pdf", parentFolderId: "33333333-3333-4333-8333-333333333333", s3Prefix: "canvas/course/module" });
    const call = vi.mocked(sql).mock.calls.at(-1);
    expect(call).toContain("7");
    expect(call).toContain("BTrees.pdf");
    expect(call).toContain(true);
    expect(queryText(call ?? [])).toContain("OR app.canvas_imports.status IN ('error', 'forbidden', 'cancelled')");
  });

  it("preserves an authentication failure as a job-level stop", async () => {
    await expect(fetchResource(async () => ({ data: null, forbidden: false, unauthorized: true,
      error: "Invalid or expired Canvas token" }), "42", "user", "Databases", "modules", "job"))
      .rejects.toThrow("Invalid or expired Canvas token");
    expect(sql).not.toHaveBeenCalled();
  });

  it("does not turn a database outage into a successful partial import", async () => {
    vi.mocked(sql).mockRejectedValueOnce(new Error("database unavailable"));
    await expect(fetchResource(async () => ({ data: null, forbidden: false, error: "Canvas API error: 404" }),
      "42", "11111111-1111-4111-8111-111111111111", "Databases", "modules", "22222222-2222-4222-8222-222222222222"))
      .rejects.toThrow("database unavailable");
  });
});

describe("Canvas extraction stage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(sql).mockReset().mockResolvedValue([]);
  });
  afterEach(() => {
    vi.mocked(sql).mockReset().mockResolvedValue([]);
  });

  it("claims a stored source once and extracts without downloading from Canvas", async () => {
    const source = Buffer.from("stored content");
    vi.mocked(sql).mockImplementation(async (parts) => {
      const query = Array.from(parts).join("");
      if (query.includes("SET status = 'indexing', claim_token")) return [{
        id: "import-1", job_id: "job-1", user_id: "user-1", note_id: "note-1",
        filename: "notes.txt", mime_type: "text/plain", parent_folder_id: null,
        canvas_course_id: "42", canvas_module_id: "7", imported_file_cache_id: null,
        source_s3_key: "canvas/notes.txt",
      }] as never;
      if (query.includes("SELECT note_id FROM app.notes")) return [{ note_id: "note-1" }] as never;
      if (query.includes("SELECT COUNT(*) as count")) return [{ count: "1" }] as never;
      return [] as never;
    });
    const getObjectAndMeta = vi.fn().mockResolvedValue({ buffer: source });
    vi.mocked(getStorageProvider).mockReturnValue({ getObjectAndMeta } as never);
    vi.mocked(processRagPipeline).mockResolvedValue({ noteId: "note-1", chunksStored: 1 } as never);

    await expect(processCanvasExtract({ importRecordId: "import-1", jobId: "job-1", userId: "user-1" })).resolves.toBe(true);

    expect(getObjectAndMeta).toHaveBeenCalledWith("canvas/notes.txt");
    expect(processRagPipeline).toHaveBeenCalledWith(
      "note-1", "user-1", null, source,
      expect.objectContaining({ jobId: "job-1", importRecordId: "import-1", s3Key: "canvas/notes.txt" }),
      expect.any(Function),
    );
    expect(vi.mocked(sql).mock.calls.some((call) =>
      queryText(call).includes("SET status = ") && call[1] === "complete",
    )).toBe(true);
  });

  it("does not read the source when another delivery claimed the stage", async () => {
    const storage = new StoreS3({
      bucket: "synthetic",
      accessKey: "synthetic",
      secretKey: "synthetic",
    });
    const read = vi.spyOn(storage, "getObjectAndMeta").mockResolvedValue({});
    vi.mocked(getStorageProvider).mockReturnValue(storage);
    await expect(processCanvasExtract({ importRecordId: "import-1", jobId: "job-1", userId: "user-1" })).resolves.toBe(true);
    expect(read).not.toHaveBeenCalled();
  });

  it("republishes a pending extraction after a lost enqueue", async () => {
    vi.mocked(sql).mockImplementation(async (parts) =>
      Array.from(parts).join("").includes("WHERE imported.status = 'pending_extract'")
        ? [{ importRecordId: "import-1", jobId: "job-1", userId: "user-1" }] as never
        : [] as never);

    await expect(recoverPendingCanvasExtracts()).resolves.toBe(1);
    expect(enqueueCanvasJob).toHaveBeenCalledWith("canvas-extract", {
      importRecordId: "import-1", jobId: "job-1", userId: "user-1",
    });
  });
});

describe("processDirectExtraction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    { attempt: 0, expectedStatus: "pending" },
    { attempt: 2, expectedStatus: "failed" },
  ])("records $expectedStatus on a storage read error at attempt $attempt", async ({ attempt, expectedStatus }) => {
    const error = new Error("storage temporarily unavailable");
    const storage = new StoreS3({
      bucket: "synthetic",
      accessKey: "synthetic",
      secretKey: "synthetic",
    });
    vi.spyOn(storage, "getObjectAndMeta").mockRejectedValue(error);
    vi.mocked(getStorageProvider).mockReturnValue(storage);
    sqlMock
      .mockResolvedValueOnce([{ status: "pending" }])
      .mockResolvedValueOnce([{ id: "ingestion-job-123", s3_key: "notes/note-123/lecture.pdf" }]);

    const result = processDirectExtraction({
      noteId: "note-123",
      userId: "user-123",
      s3Key: "notes/note-123/lecture.pdf",
      mimeType: "application/pdf",
    }, attempt);

    if (expectedStatus === "pending") {
      await expect(result).rejects.toBe(error);
    } else {
      await expect(result).resolves.toBeUndefined();
    }
    expect(sqlMock.mock.calls.some((call) =>
      call.includes(expectedStatus) && queryText(call).includes("UPDATE app.ingestion_jobs"),
    )).toBe(true);
    expect(processRagPipeline).not.toHaveBeenCalled();
  });

  it("passes the original binary object buffer to PDF extraction", async () => {
    const pdfBuffer = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0xff, 0x00]);
    const getObjectAndMeta = vi.fn().mockResolvedValue({ buffer: pdfBuffer });

    vi.mocked(sql)
      .mockResolvedValueOnce([{ status: "pending" }] as never)
      .mockResolvedValueOnce([{ id: "ingestion-job-123", s3_key: "notes/note-123/lecture.pdf", mime_type: "application/pdf" }] as never)
      .mockResolvedValueOnce([{ parent_id: null }] as never)
      .mockResolvedValueOnce([] as never);
    vi.mocked(getStorageProvider).mockReturnValue({ getObjectAndMeta } as never);
    vi.mocked(processRagPipeline).mockResolvedValue({
      noteId: "note-123",
      chunksStored: 2,
    } as never);

    await processDirectExtraction({
      noteId: "note-123",
      userId: "user-123",
      s3Key: "notes/note-123/lecture.pdf",
      filename: "lecture.pdf",
      mimeType: "application/pdf",
    });

    expect(getObjectAndMeta).toHaveBeenCalledWith(
      "notes/note-123/lecture.pdf",
    );
    expect(processRagPipeline).toHaveBeenCalledWith(
      "note-123",
      "user-123",
      null,
      pdfBuffer,
      expect.objectContaining({
        filename: "lecture.pdf",
        mimeType: "application/pdf",
      }),
      expect.any(Function),
    );

    const completionQuery = vi
      .mocked(sql)
      .mock.calls.map((call) => queryText(call))
      .find((query: string | undefined) => query?.includes("SET status = 'done'"));
    expect(completionQuery).toContain("chunks_stored");
  });

  it("does not start a direct extraction once Trash has cancelled its claim", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([{ status: "pending" }] as never)
      .mockResolvedValueOnce([] as never);

    await processDirectExtraction({
      noteId: "note-123",
      userId: "user-123",
      s3Key: "notes/note-123/lecture.pdf",
      filename: "lecture.pdf",
      mimeType: "application/pdf",
    });

    expect(processRagPipeline).not.toHaveBeenCalled();
  });

  it("requeues a row left processing by a dead worker under the upload's title", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([{
        id: "ingestion-job-123",
        note_id: "note-123",
        user_id: "user-123",
        s3_key: "notes/note-123/lecture.pdf",
        mime_type: "application/pdf",
        title: "lecture.pdf",
      }] as never);

    await expect(recoverStuckDirectExtractions()).resolves.toBe(1);

    expect(enqueueCanvasJob).toHaveBeenCalledWith(
      "extract",
      {
        noteId: "note-123",
        userId: "user-123",
        s3Key: "notes/note-123/lecture.pdf",
        mimeType: "application/pdf",
        filename: "lecture.pdf",
      },
      expect.objectContaining({ jobId: "extract-recover-ingestion-job-123" }),
    );
  });

  it("fails a file whose recovery also died before requeueing others", async () => {
    vi.mocked(sql).mockResolvedValueOnce([] as never).mockResolvedValueOnce([] as never);

    await recoverStuckDirectExtractions();

    const [failQuery, requeueQuery] = vi.mocked(sql).mock.calls.map(queryText);
    expect(failQuery).toContain("SET status = 'failed'");
    expect(vi.mocked(sql).mock.calls[0].slice(1)).toContain("Extraction worker stopped responding");
    expect(requeueQuery).toContain("SET status = 'pending'");
  });

  it("keeps sweeping when one requeue cannot be published", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        { id: "a", note_id: "n-a", user_id: "u", s3_key: "k-a", mime_type: null, title: "a.pdf" },
        { id: "b", note_id: "n-b", user_id: "u", s3_key: "k-b", mime_type: null, title: "b.pdf" },
      ] as never);
    vi.mocked(enqueueCanvasJob).mockRejectedValueOnce(new Error("redis down"));

    await expect(recoverStuckDirectExtractions()).resolves.toBe(1);
    expect(enqueueCanvasJob).toHaveBeenCalledTimes(2);
  });

  it("does not read an object key that is not stored on the ingestion job", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([{ status: "pending" }] as never)
      .mockResolvedValueOnce([] as never);

    await processDirectExtraction({
      noteId: "note-123",
      userId: "user-123",
      s3Key: "notes/victim/secret.pdf",
      mimeType: "application/pdf",
    });

    const claim = vi.mocked(sql).mock.calls.map(queryText).find((query) =>
      query.includes("UPDATE app.ingestion_jobs") && query.includes("s3_key ="),
    );
    expect(claim).toBeTruthy();
    expect(getStorageProvider).not.toHaveBeenCalled();
    expect(processRagPipeline).not.toHaveBeenCalled();
  });
});

describe("processCanvasFile ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("acknowledges a delayed message for a newer import generation without mutating it", async () => {
    vi.mocked(sql).mockResolvedValueOnce([
      {
        id: "11111111-1111-4111-8111-111111111111",
        job_id: "22222222-2222-4222-8222-222222222222",
        user_id: "33333333-3333-4333-8333-333333333333",
        status: "pending",
        canvas_token: "ciphertext",
        canvas_domain: "canvas.example",
      },
    ] as never);

    await expect(
      processCanvasFile({
        importRecordId: "11111111-1111-4111-8111-111111111111",
        jobId: "44444444-4444-4444-8444-444444444444",
        userId: "33333333-3333-4333-8333-333333333333",
      }),
    ).resolves.toBe(true);
    expect(vi.mocked(sql).mock.calls.map(queryText).join("\n")).not.toMatch(
      /UPDATE app\.canvas_imports/,
    );
  });

  it("acknowledges a duplicate delivery that loses the pending claim", async () => {
    const jobId = "22222222-2222-4222-8222-222222222222";
    const userId = "33333333-3333-4333-8333-333333333333";
    vi.mocked(sql)
      .mockResolvedValueOnce([
        {
          id: "11111111-1111-4111-8111-111111111111",
          job_id: jobId,
          user_id: userId,
          status: "pending",
          canvas_token: "ciphertext",
          canvas_domain: "canvas.example",
        },
      ] as never)
      .mockResolvedValueOnce([] as never);

    await expect(
      processCanvasFile({
        importRecordId: "11111111-1111-4111-8111-111111111111",
        jobId,
        userId,
      }),
    ).resolves.toBe(true);

    expect(vi.mocked(processRagPipeline)).not.toHaveBeenCalled();
  });

  it("marks a file locked after discovery as forbidden instead of reusing the cache", async () => {
    const jobId = "22222222-2222-4222-8222-222222222222";
    const userId = "33333333-3333-4333-8333-333333333333";
    const getFile = vi.fn().mockResolvedValue({
      data: { id: "9", display_name: "week1.pdf", locked_for_user: true, lock_explanation: "Locked until Monday" },
      forbidden: false,
    });
    vi.mocked(CanvasClient).mockImplementation(function () {
      return { getFile };
    } as never);
    vi.mocked(sql)
      .mockResolvedValueOnce([
        {
          id: "11111111-1111-4111-8111-111111111111",
          job_id: jobId,
          user_id: userId,
          status: "pending",
          canvas_course_id: "7",
          canvas_file_id: "9",
          canvas_token: "ciphertext",
          canvas_domain: "canvas.example",
        },
      ] as never)
      .mockResolvedValueOnce([{ id: "11111111-1111-4111-8111-111111111111", execution_attempts: 1 }] as never);

    await processCanvasFile({ importRecordId: "11111111-1111-4111-8111-111111111111", jobId, userId });

    expect(getFile).toHaveBeenCalledWith("7", "9");
    const statusUpdate = vi.mocked(sql).mock.calls.find((call) => call.includes("forbidden" as never));
    expect(statusUpdate).toContain("Locked until Monday");
    expect(vi.mocked(processRagPipeline)).not.toHaveBeenCalled();
  });
});

describe("processMarkerComplete", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const markerJob = {
    callback_id: "11111111-1111-4111-8111-111111111111",
    note_id: "22222222-2222-4222-8222-222222222222",
    user_id: "33333333-3333-4333-8333-333333333333",
    canvas_job_id: null,
    parent_folder_id: null,
    filename: "lecture.pdf",
    mime_type: "application/pdf",
    result_key:
      "marker-results/11111111-1111-4111-8111-111111111111.json",
    completion_attempts: 1,
  };

  function markerResult(overrides: Record<string, unknown> = {}) {
    return Buffer.from(
      JSON.stringify({
        schema_version: 1,
        request_id: markerJob.callback_id,
        result_key: markerJob.result_key,
        success: true,
        format: "markdown",
        output: "# extracted",
        images: {},
        metadata: null,
        ...overrides,
      }),
    );
  }

  it("completes a database-bound result without trusting queue identity", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([markerJob] as never)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([{ callback_id: markerJob.callback_id }] as never)
      .mockResolvedValueOnce([{ callback_id: markerJob.callback_id }] as never);
    vi.mocked(getStorageProvider).mockReturnValue({
      getObjectMeta: vi.fn().mockResolvedValue({ contentLength: 256 }),
      getObject: vi.fn().mockResolvedValue(markerResult()),
    } as never);
    vi.mocked(processRagPipeline).mockResolvedValue({
      noteId: "note-123",
      chunksStored: 3,
    } as never);

    await processMarkerComplete({ markerJobId: markerJob.callback_id });

    expect(processRagPipeline).toHaveBeenCalledWith(
      markerJob.note_id,
      markerJob.user_id,
      null,
      null,
      expect.objectContaining({
        filename: "lecture.pdf",
        mimeType: "application/pdf",
        retryOnFailure: false,
        extractionOverride: expect.objectContaining({
          source: "marker",
          rawText: "# extracted",
        }),
      }),
      expect.any(Function),
    );
    expect(
      vi
        .mocked(sql)
        .mock.calls.some((call) =>
          queryText(call).includes("SET status = 'completed'"),
        ),
    ).toBe(true);
    expect(
      vi
        .mocked(sql)
        .mock.calls.some((call) =>
          queryText(call).includes("SET status = 'complete', note_id = "),
        ),
    ).toBe(true);
  });

  it("records the applied page_range from a validated stored result", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([markerJob] as never)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([{ callback_id: markerJob.callback_id }] as never)
      .mockResolvedValueOnce([{ callback_id: markerJob.callback_id }] as never);
    vi.mocked(getStorageProvider).mockReturnValue({
      getObjectMeta: vi.fn().mockResolvedValue({ contentLength: 256 }),
      getObject: vi
        .fn()
        .mockResolvedValue(markerResult({ output: "# preview", page_range: "0-2" })),
    } as never);
    vi.mocked(processRagPipeline).mockResolvedValue({
      noteId: "note-123",
      chunksStored: 1,
    } as never);

    await processMarkerComplete({ markerJobId: markerJob.callback_id });

    expect(processRagPipeline).toHaveBeenCalledWith(
      markerJob.note_id,
      markerJob.user_id,
      null,
      null,
      expect.objectContaining({
        extractionOverride: expect.objectContaining({
          source: "marker",
          pageRange: "0-2",
        }),
      }),
      expect.any(Function),
    );
  });

  it.each([
    ["a mismatched result", { request_id: "other" }, 1],
    ["a scan that came back as pictures only", { output: "![](_page_0_Picture_0.jpeg)\n\n![](_page_1_Picture_0.jpeg)" }, 0],
  ])("rejects %s before any RAG write", async (_name, overrides, errorsLogged) => {
    vi.mocked(sql).mockResolvedValueOnce([markerJob] as never);
    vi.mocked(getStorageProvider).mockReturnValue({
      getObjectMeta: vi.fn().mockResolvedValue({ contentLength: 256 }),
      getObject: vi.fn().mockResolvedValue(markerResult(overrides)),
    } as never);

    await processMarkerComplete({ markerJobId: markerJob.callback_id });

    expect(processRagPipeline).not.toHaveBeenCalled();
    expect(vi.mocked(sql).mock.calls.some((call) =>
      queryText(call).includes("UPDATE app.marker_jobs") &&
      call[1] === "invalid_result" &&
      call.some((value) => value === markerJob.callback_id),
    )).toBe(true);
    expect(logger.error).toHaveBeenCalledTimes(errorsLogged);
  });
});

describe("processExtractionRetry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("marks pending retry imports complete after successful indexing", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([
        {
          id: "import-123",
          status: "pending_retry",
          job_id: "job-123",
          imported_file_cache_id: null,
          source_s3_key: "canvas/user/file.txt",
        },
      ] as never)
      .mockResolvedValueOnce([
        {
          id: "import-123",
          job_id: "job-123",
          imported_file_cache_id: null,
        },
      ] as never)
      .mockResolvedValueOnce([{ id: "import-123" }] as never)
      .mockResolvedValueOnce([] as never)
      // The parent remains active while other files are still running.
      .mockResolvedValueOnce([{ count: "2" }] as never);

    vi.mocked(getStorageProvider).mockReturnValue({
      getObjectAndMeta: vi
        .fn()
        .mockResolvedValue({ buffer: Buffer.from("lecture notes") }),
    } as never);

    vi.mocked(processRagPipeline).mockResolvedValue({
      noteId: "note-123",
      chunksStored: 1,
    } as never);

    await processExtractionRetry({
      noteId: "note-123",
      userId: "user-123",
      s3Key: "canvas/user/file.txt",
      filename: "file.txt",
      mimeType: "text/plain",
      parentFolderId: null,
      attempt: 1,
      importRecordId: "import-123",
      jobId: "job-123",
    });

    const updateQueries: string[] = vi
      .mocked(sql)
      .mock.calls.map((call) => queryText(call))
      .filter((query: string | undefined) =>
        query?.includes("UPDATE app.canvas_imports"),
      );

    expect(updateQueries.some((query) => query.includes("status = 'complete'")))
      .toBe(true);
    expect(updateQueries.some((query) => query.includes("note_id ="))).toBe(
      true,
    );
  });

  it("does not re-index a completed Canvas retry after duplicate delivery", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([
        {
          id: "import-123",
          status: "complete",
          job_id: "job-123",
          imported_file_cache_id: null,
        },
      ] as never)
      .mockResolvedValueOnce([] as never);

    await processExtractionRetry({
      noteId: "note-123",
      userId: "user-123",
      s3Key: "canvas/user/file.txt",
      filename: "file.txt",
      mimeType: "text/plain",
      parentFolderId: null,
      attempt: 1,
      importRecordId: "import-123",
      jobId: "job-123",
    });

    expect(processRagPipeline).not.toHaveBeenCalled();
  });

  it("does not claim a Canvas retry whose message names a different object", async () => {
    vi.mocked(sql).mockResolvedValueOnce([
      {
        id: "import-123",
        status: "pending_retry",
        job_id: "job-123",
        imported_file_cache_id: null,
        source_s3_key: "canvas/user/file.txt",
      },
    ] as never);

    await processExtractionRetry({
      noteId: "note-123",
      userId: "user-123",
      s3Key: "notes/victim/secret.pdf",
      filename: "file.txt",
      mimeType: "text/plain",
      parentFolderId: null,
      attempt: 1,
      importRecordId: "import-123",
      jobId: "job-123",
    });

    expect(vi.mocked(sql).mock.calls.map(queryText).join("\n")).not.toMatch(
      /UPDATE app\.canvas_imports/,
    );
    expect(getStorageProvider).not.toHaveBeenCalled();
    expect(processRagPipeline).not.toHaveBeenCalled();
  });

  it("re-enqueues a stale durable Canvas retry with its exact row generation", async () => {
    vi.mocked(sql).mockResolvedValueOnce([
      {
        import_record_id: "import-123", retry_seq: 3, retry_attempts: 2, next_attempt_at: new Date(Date.now() + 400_000),
        note_id: "note-123",
        user_id: "user-123",
        job_id: "job-123",
        filename: "lecture.pdf",
        mime_type: "application/pdf",
        parent_folder_id: null,
        s3_key: "imports/shared/lecture.pdf",
      },
    ] as never);

    await expect(recoverPendingExtractionRetries()).resolves.toBe(1);

    expect(enqueueExtractRetryJob).toHaveBeenCalledWith(
      expect.objectContaining({
        importRecordId: "import-123",
        jobId: "job-123",
        noteId: "note-123", retrySeq: 3, attempt: 3,
      }), expect.any(Number),
    );
  });
});

describe("ordinary Canvas document publication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const sqlMock = sql as unknown as ReturnType<typeof vi.fn> & {
      begin: ReturnType<typeof vi.fn>;
    };
    sqlMock.mockReset();
    sqlMock.begin = vi.fn(
      async (callback: (tx: typeof sqlMock) => unknown) => callback(sqlMock),
    );
    sqlMock.mockImplementation((parts: TemplateStringsArray) => {
      const query = parts.join("");
      if (query.includes("SELECT n.note_id FROM app.notes n")) {
        return Promise.resolve([{ note_id: "binary-note" }]);
      }
      return Promise.resolve([]);
    });
  });

  it("publishes the extracted Markdown note as the completed import", async () => {
    const file = {
      id: "42",
      display_name: "lecture.docx",
      filename: "lecture.docx",
      content_type:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      url: "https://canvas.example/files/42/download",
    };
    const storage = {
      hasObject: vi.fn(),
      putObject: vi.fn().mockResolvedValue(undefined),
    };
    const client = {
      baseUrl: "https://canvas.example/api/v1",
      confirmFileDownload: vi.fn().mockResolvedValue({ forbidden: false, error: null }),
      downloadFile: vi.fn().mockResolvedValue({
        buffer: Buffer.from("docx bytes"),
        forbidden: false,
      }),
    };
    vi.mocked(processRagPipeline).mockResolvedValue({
      noteId: "markdown-note",
      chunksStored: 1,
    } as never);

    await runFileImportWithGuard("import-123", file, {
      userId: "user-123",
      courseId: "1",
      moduleId: null,
      parentFolderId: null,
      client,
      storage,
      s3Prefix: "canvas/user-123",
      jobId: "job-123",
    });

    const completionCall = vi
      .mocked(sql)
      .mock.calls.find(
        (call) =>
          queryText(call).includes("UPDATE app.canvas_imports") &&
          call[1] === "complete",
      );
    expect(completionCall?.[2]).toBe("markdown-note");
  });
});

describe("shared imported PDF cache integrity", () => {
  const file = {
    id: "42",
    display_name: "lecture.pdf",
    filename: "lecture.pdf",
    content_type: "application/pdf",
    size: 13,
    updated_at: "2026-08-06T20:00:00Z",
    url: "https://canvas.example/files/42/download",
  };
  const cache = {
    id: "cache-123",
    sha256: "a".repeat(64),
    status: "ready",
    replayable: true,
    storage_key: "imports/shared/aabbcc.pdf",
    mime_type: "application/pdf",
    file_size: 13,
  };
  const rebuiltCache = {
    ...cache,
    status: "processing",
    replayable: false,
  };

  function configureSql({
    sourceCache = null,
    shaCache = null,
    existingNote = false,
  }: {
    sourceCache?: Record<string, unknown> | null;
    shaCache?: Record<string, unknown> | null;
    existingNote?: boolean;
  }) {
    const sqlMock = sql as unknown as ReturnType<typeof vi.fn> & {
      begin: ReturnType<typeof vi.fn>;
    };
    sqlMock.mockReset();
    sqlMock.begin = vi.fn(async (callback: (tx: typeof sqlMock) => unknown) =>
      callback(sqlMock),
    );
    sqlMock.mockImplementation((parts: TemplateStringsArray, ...values: unknown[]) => {
      const query = parts.join("");
      if (query.includes("FROM app.imported_file_sources source")) {
        return Promise.resolve(sourceCache ? [sourceCache] : []);
      }
      if (query.includes("SELECT * FROM app.imported_file_cache")) {
        return Promise.resolve(shaCache ? [shaCache] : []);
      }
      if (query.includes("INSERT INTO app.imported_file_cache")) {
        return Promise.resolve([rebuiltCache]);
      }
      if (query.includes("SELECT n.note_id FROM app.notes n")) {
        const noteId = values.includes("lecture.pdf") ? "note-123" : "markdown-note";
        return Promise.resolve(existingNote ? [{ note_id: noteId }] : []);
      }
      if (query.includes("FOR KEY SHARE")) {
        return Promise.resolve([{ note_id: "bundle-123" }]);
      }
      return Promise.resolve([]);
    });
  }

  async function importFile({
    sourceCache = null,
    shaCache = null,
    existingNote = false,
    hasObjectResults = [],
  }: {
    sourceCache?: Record<string, unknown> | null;
    shaCache?: Record<string, unknown> | null;
    existingNote?: boolean;
    hasObjectResults?: boolean[];
  }) {
    configureSql({ sourceCache, shaCache, existingNote });
    const storage = {
      hasObject: vi.fn(),
      putObject: vi.fn().mockResolvedValue(undefined),
    };
    for (const exists of hasObjectResults) {
      storage.hasObject.mockResolvedValueOnce(exists);
    }
    const client = {
      baseUrl: "https://canvas.example/api/v1",
      confirmFileDownload: vi.fn().mockResolvedValue({ forbidden: false, error: null }),
      downloadFile: vi.fn().mockResolvedValue({
        buffer: Buffer.from("%PDF-1.4 fake"),
        forbidden: false,
      }),
    };
    vi.mocked(getStorageProvider).mockReturnValue(storage as never);
    vi.mocked(processRagPipeline).mockResolvedValue({
      noteId: "markdown-note",
      pendingMarker: true,
    } as never);

    await runFileImportWithGuard("import-123", file, {
      userId: "user-123",
      courseId: "1",
      moduleId: null,
      parentFolderId: null,
      client,
      storage,
      s3Prefix: "canvas/user-123",
    });

    return { client, storage };
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reuses a source-matched cache only after verifying its shared object", async () => {
    const { client, storage } = await importFile({
      sourceCache: cache,
      shaCache: cache,
      existingNote: true,
      hasObjectResults: [true],
    });

    expect(client.confirmFileDownload).toHaveBeenCalledWith(file.url);
    expect(client.downloadFile).not.toHaveBeenCalled();
    expect(storage.putObject).not.toHaveBeenCalled();
    expect(vi.mocked(sql)).toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining("UPDATE app.notes SET imported_file_cache_id")]),
      cache.id,
      cache.storage_key,
      "note-123",
    );
  });

  it("does not replay a shared extraction when this token cannot download the file", async () => {
    configureSql({ sourceCache: cache, shaCache: cache, existingNote: true });
    const storage = {
      hasObject: vi.fn().mockResolvedValue(true),
      putObject: vi.fn().mockResolvedValue(undefined),
    };
    const client = {
      baseUrl: "https://canvas.example/api/v1",
      confirmFileDownload: vi.fn().mockResolvedValue({ forbidden: true, error: "File download restricted" }),
      downloadFile: vi.fn(),
    };
    vi.mocked(getStorageProvider).mockReturnValue(storage as never);

    await runFileImportWithGuard("import-123", file, {
      userId: "user-123",
      courseId: "1",
      moduleId: null,
      parentFolderId: null,
      client,
      storage,
      s3Prefix: "canvas/user-123",
    });

    expect(client.downloadFile).not.toHaveBeenCalled();
    expect(storage.putObject).not.toHaveBeenCalled();
    const statusUpdate = vi.mocked(sql).mock.calls.find((call) => call.includes("forbidden" as never));
    expect(statusUpdate).toBeTruthy();
  });

  it("restores a missing binary while retaining a ready extraction", async () => {
    const { client, storage } = await importFile({
      sourceCache: cache,
      shaCache: cache,
      hasObjectResults: [false],
    });

    expect(client.downloadFile).toHaveBeenCalledWith(file.url);
    expect(storage.putObject).toHaveBeenCalledWith(
      cache.storage_key,
      expect.any(Buffer),
      { contentType: "application/pdf" },
    );
    expect(processRagPipeline).not.toHaveBeenCalled();
  });

  it("restores the binary when a matching SHA cache row has no object", async () => {
    const { client, storage } = await importFile({
      shaCache: cache,
      hasObjectResults: [false],
    });

    expect(client.downloadFile).toHaveBeenCalledWith(file.url);
    expect(storage.putObject).toHaveBeenCalledExactlyOnceWith(
      cache.storage_key,
      Buffer.from("%PDF-1.4 fake"),
      { contentType: "application/pdf" },
    );
  });
});
