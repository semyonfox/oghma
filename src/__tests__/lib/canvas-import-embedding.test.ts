import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class MarkerSubmissionCancelledError extends Error {}
  return {
    sql: vi.fn().mockResolvedValue([]),
    extractContentFromBuffer: vi.fn(),
    getStorageProvider: vi.fn(),
    persistMarkerAssetsForNote: vi.fn(),
    replaceNoteEmbeddings: vi.fn(),
    moveNoteToExtractionBundle: vi.fn(),
    markerQueueEnabled: vi.fn(),
    processAllPdfsWithMarker: vi.fn(),
    submitMarkerJob: vi.fn(),
    enqueueExtractionRetry: vi.fn(),
    cacheInvalidate: vi.fn().mockResolvedValue(undefined),
    cacheKeys: {
      note: vi.fn((userId: string, noteId: string) => `note:${userId}:${noteId}`),
    },
    MarkerSubmissionCancelledError,
  };
});

vi.mock("@/database/pgsql", () => ({ default: mocks.sql }));
vi.mock("@/lib/rag/strip-markdown", () => ({
  stripMarkdown: vi.fn((value: string) => value),
}));
vi.mock("@/lib/storage/init.ts", () => ({
  getStorageProvider: mocks.getStorageProvider,
}));
vi.mock("@/lib/notes/extraction-bundle.ts", () => ({
  moveNoteToExtractionBundle: mocks.moveNoteToExtractionBundle,
}));
vi.mock("@/lib/rag/indexing.ts", () => ({
  replaceNoteEmbeddings: mocks.replaceNoteEmbeddings,
}));
vi.mock("@/lib/cache", () => ({
  cacheInvalidate: mocks.cacheInvalidate,
  cacheKeys: mocks.cacheKeys,
}));
vi.mock("@/lib/canvas/extraction-retry.ts", () => ({
  enqueueExtractionRetry: mocks.enqueueExtractionRetry,
  MAX_EXTRACTION_RETRIES: 3,
}));
vi.mock("@/lib/ingestion/extraction-core.ts", () => ({
  extractContentFromBuffer: mocks.extractContentFromBuffer,
}));
vi.mock("@/lib/marker/output.ts", () => ({
  persistMarkerAssetsForNote: mocks.persistMarkerAssetsForNote,
}));
vi.mock("@/lib/canvas/async-limiter", () => ({
  createAsyncLimiter: vi.fn(
    () => async (task: () => Promise<unknown>) => task(),
  ),
}));
vi.mock("@/lib/canvas/import-metrics", () => ({
  parseEnvConcurrency: vi.fn(() => 1),
}));
vi.mock("@/lib/logger.ts", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/text-sanitize.ts", () => ({
  sanitizePostgresText: vi.fn((value: string) => value),
}));
vi.mock("@/lib/marker/serverless.ts", () => ({
  markerQueueEnabled: mocks.markerQueueEnabled,
  processAllPdfsWithMarker: mocks.processAllPdfsWithMarker,
  submitMarkerJob: mocks.submitMarkerJob,
  MarkerSubmissionCancelledError: mocks.MarkerSubmissionCancelledError,
}));

import logger from "@/lib/logger.ts";
import { processRagPipeline } from "@/lib/canvas/import-embedding";

describe("processRagPipeline PDF bundles", () => {
  const findOrCreateNote = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sql.mockResolvedValue([{ note_id: "pdf-note" }]);
    mocks.moveNoteToExtractionBundle.mockResolvedValue("bundle-123");
    mocks.markerQueueEnabled.mockReturnValue(false);
    mocks.processAllPdfsWithMarker.mockReturnValue(false);
    mocks.extractContentFromBuffer.mockResolvedValue({
      rawText: "# Lecture notes",
      chunks: ["Lecture notes"],
      source: "marker",
      markerImages: {},
      markerMetadata: null,
      pageRange: null,
    });
    mocks.getStorageProvider.mockReturnValue({});
    mocks.persistMarkerAssetsForNote.mockResolvedValue({
      markdown: "# Lecture notes",
      imageCount: 0,
    });
    mocks.replaceNoteEmbeddings.mockResolvedValue(1);
    findOrCreateNote.mockResolvedValue({ noteId: "markdown-note", created: true });
  });

  it("moves an uploaded PDF into its named folder before writing Markdown", async () => {
    await expect(
      processRagPipeline(
        "pdf-note",
        "user-1",
        null,
        Buffer.from("%PDF"),
        {
          filename: "Lecture 03.pdf",
          mimeType: "application/pdf",
        },
        findOrCreateNote,
      ),
    ).resolves.toEqual({ noteId: "markdown-note", chunksStored: 1 });

    expect(findOrCreateNote).toHaveBeenCalledWith(
      "user-1",
      "Lecture 03.md",
      "bundle-123",
      expect.objectContaining({
        content: "# Lecture notes",
        extractedFromNoteId: "pdf-note",
      }),
    );
  });

  it.each([
    ["no converter", { rawText: "", chunks: [], source: "skipped" }, "No text: no converter available"],
    ["pictures only", { rawText: "![](page-1.png)\n\n![](page-2.png)", chunks: [], source: "marker" }, "No text: extraction returned no text"],
  ])("says when a file ends up with no text: %s", async (_name, extraction, noText) => {
    mocks.extractContentFromBuffer.mockResolvedValue(extraction);
    const result = await processRagPipeline("pdf-note", "user-1", null, Buffer.from("PK"), {
      filename: "essay.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    }, findOrCreateNote);
    expect(result?.noText).toBe(noText);
    expect(logger.warn).toHaveBeenCalledWith("file has no text", expect.objectContaining({ noteId: "pdf-note", fileType: "docx" }));
  });

  it("records the bundle as the Marker completion parent", async () => {
    mocks.markerQueueEnabled.mockReturnValue(true);
    mocks.processAllPdfsWithMarker.mockReturnValue(true);
    mocks.submitMarkerJob.mockResolvedValue({
      markerJobId: "marker-123",
      provider: "runpod",
      resultKey: "marker-results/marker-123.json",
    });

    await expect(
      processRagPipeline(
        "pdf-note",
        "user-1",
        "module-1",
        Buffer.from("%PDF"),
        {
          filename: "Lecture 03.pdf",
          mimeType: "application/pdf",
          s3Key: "notes/pdf-note/Lecture-03.pdf",
        },
        findOrCreateNote,
      ),
    ).resolves.toEqual({
      noteId: "pdf-note",
      chunksStored: 0,
      pendingMarker: true,
    });

    expect(mocks.submitMarkerJob).toHaveBeenCalledWith(
      expect.objectContaining({
        noteId: "pdf-note",
        parentFolderId: "bundle-123",
      }),
    );
    expect(mocks.extractContentFromBuffer).not.toHaveBeenCalled();
  });

  it("ties a direct upload companion to the source file, not a same-titled note", async () => {
    const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    await processRagPipeline(
      "upload-note",
      "user-1",
      "folder-1",
      Buffer.from("docx"),
      { filename: "essay.docx", mimeType: docx },
      findOrCreateNote,
    );

    expect(findOrCreateNote).toHaveBeenCalledWith(
      "user-1",
      "essay.md",
      "folder-1",
      expect.objectContaining({
        canvasImportId: null,
        extractedFromNoteId: "upload-note",
      }),
    );
  });

  it("keeps a canvas companion matched by its import id", async () => {
    const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    await processRagPipeline(
      "upload-note",
      "user-1",
      "folder-1",
      Buffer.from("docx"),
      { filename: "essay.docx", mimeType: docx, importRecordId: "import-1" },
      findOrCreateNote,
    );

    expect(findOrCreateNote).toHaveBeenCalledWith(
      "user-1",
      "essay.md",
      "folder-1",
      expect.objectContaining({
        canvasImportId: "import-1",
        extractedFromNoteId: null,
      }),
    );
  });

  it("publishes text content before the embedding write finishes", async () => {
    mocks.extractContentFromBuffer.mockResolvedValue({
      rawText: "Readable text before vectors finish",
      chunks: ["Readable text before vectors finish"],
      source: "text",
    });
    mocks.sql
      .mockResolvedValueOnce([{ is_import_cache_source: false }])
      .mockResolvedValueOnce([{ note_id: "text-note" }])
      .mockResolvedValueOnce([{ note_id: "text-note" }]);

    await expect(
      processRagPipeline(
        "text-note",
        "user-1",
        null,
        Buffer.from("Readable text before vectors finish"),
        { filename: "lecture.md", mimeType: "text/markdown" },
        findOrCreateNote,
      ),
    ).resolves.toEqual({ noteId: "text-note", chunksStored: 1 });

    const publishQuery = mocks.sql.mock.calls
      .map((call: unknown[]) => (call[0] as TemplateStringsArray)?.join(""))
      .find((query: string | undefined) => query?.includes("SET content = CASE"));
    expect(publishQuery).toContain("WHEN COALESCE(content, '') = ''");
  });
});
