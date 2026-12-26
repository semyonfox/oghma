import { afterEach, describe, expect, it, vi } from "vitest";

const queueAdd = vi.hoisted(() => vi.fn());
const queueConstructor = vi.hoisted(() =>
  vi.fn().mockImplementation(function QueueMock() {
    return {
      add: queueAdd,
      addBulk: vi.fn(),
    };
  }),
);

const redisConstructor = vi.hoisted(() =>
  vi.fn().mockImplementation(function RedisMock() {
    return {
      disconnect: vi.fn(),
    };
  }),
);

vi.mock("bullmq", () => ({
  Queue: queueConstructor,
}));

vi.mock("ioredis", () => ({
  default: redisConstructor,
}));

const message = {
  noteId: "00000000-0000-4000-8000-000000000001",
  userId: "00000000-0000-4000-8000-000000000002",
  s3Key: "uploads/lecture.pdf",
  filename: "lecture.pdf",
  mimeType: "application/pdf",
  parentFolderId: null,
  attempt: 0,
};

describe("BullMQ queue prefixing", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    queueConstructor.mockClear();
    queueAdd.mockClear();
    redisConstructor.mockClear();
  });

  it.each([
    [0, 30],
    [1, 120],
    [2, 480],
    [3, 900],
    [99, 900],
  ])("publishes attempt %i on the Canvas queue with a %i second delay", async (attempt, delay) => {
    vi.stubEnv("QUEUE_PREFIX", "oghma-dev");

    const { enqueueExtractionRetry } = await import("@/lib/canvas/extraction-retry");
    await expect(
      enqueueExtractionRetry({ ...message, attempt }),
    ).resolves.toEqual({ delaySeconds: delay });

    expect(queueConstructor).toHaveBeenCalledExactlyOnceWith(
      "oghma-dev-canvas-import",
      expect.objectContaining({ connection: expect.anything() }),
    );
    expect(queueAdd).toHaveBeenCalledExactlyOnceWith(
      "extract-retry",
      { type: "extract-retry", ...message, attempt: attempt + 1 },
      expect.objectContaining({ delay: delay * 1000 }),
    );
  });

  it("propagates extraction retry publication failures", async () => {
    queueAdd.mockRejectedValueOnce(new Error("queue unavailable"));
    const { enqueueExtractionRetry } = await import("@/lib/canvas/extraction-retry");

    await expect(enqueueExtractionRetry(message)).rejects.toThrow(
      "queue unavailable",
    );
  });

  it("uses the same configured attempt limit exposed to consumers", async () => {
    vi.stubEnv("QUEUE_PREFIX", "oghma-dev");
    vi.stubEnv("CANVAS_FILE_QUEUE_MAX_ATTEMPTS", "5");

    const { enqueueCanvasJob, getCanvasQueueAttemptLimit } = await import(
      "@/lib/queue"
    );
    await enqueueCanvasJob("canvas-discover", { jobId: "job-1" });

    expect(getCanvasQueueAttemptLimit()).toBe(5);
    expect(queueAdd).toHaveBeenCalledWith(
      "canvas-discover",
      { type: "canvas-discover", jobId: "job-1" },
      expect.objectContaining({ attempts: 5 }),
    );
  });

  it("carries the request id in the message so the job can be traced to it", async () => {
    const { enqueueCanvasJob } = await import("@/lib/queue");
    const { withTrace } = await import("@/lib/trace");
    await withTrace(() => enqueueCanvasJob("canvas-discover", { jobId: "job-1" }), "0123abcd");

    expect(queueAdd.mock.lastCall?.[1]).toEqual({ type: "canvas-discover", jobId: "job-1", requestId: "0123abcd" });
  });

  it("uses a fresh queue id when republishing stale chat work", async () => {
    vi.stubEnv("QUEUE_PREFIX", "oghma-dev");

    const { enqueueRecoveredChatGeneration } = await import("@/lib/queue");
    await enqueueRecoveredChatGeneration(
      "11111111-1111-1111-1111-111111111111",
    );

    expect(queueAdd).toHaveBeenCalledWith(
      "chat-generation",
      {
        type: "chat-generation",
        generationId: "11111111-1111-1111-1111-111111111111",
      },
      expect.objectContaining({
        jobId: expect.stringMatching(
          /^recovery-11111111-1111-1111-1111-111111111111-/,
        ),
        attempts: 2,
      }),
    );
  });

  it("uses QUEUE_PREFIX in the queue names shared by producers and workers", async () => {
    vi.stubEnv("QUEUE_PREFIX", "oghma-dev");

    const {
      CANVAS_IMPORT_QUEUE,
      EXTRACT_RETRY_QUEUE,
      CHAT_GENERATION_QUEUE,
      MARKER_DISPATCH_QUEUE,
      getCanvasImportQueue,
      getChatGenerationQueue,
      getMarkerDispatchQueue,
    } = await import("@/lib/queue");

    expect(CANVAS_IMPORT_QUEUE).toBe("oghma-dev-canvas-import");
    expect(EXTRACT_RETRY_QUEUE).toBe("oghma-dev-extract-retry");
    expect(CHAT_GENERATION_QUEUE).toBe("oghma-dev-chat-generation");
    expect(MARKER_DISPATCH_QUEUE).toBe("oghma-dev-marker-dispatch");

    getCanvasImportQueue();
    getChatGenerationQueue();
    getMarkerDispatchQueue();

    expect(
      queueConstructor.mock.calls.map(([name]) => name).sort(),
    ).toEqual([
      "oghma-dev-canvas-import",
      "oghma-dev-chat-generation",
      "oghma-dev-marker-dispatch",
    ]);
  });

  it("queues one application-originated Marker dispatch and leaves recovery to the DB", async () => {
    vi.stubEnv("QUEUE_PREFIX", "oghma-dev");

    const { enqueueMarkerDispatchJob } = await import("@/lib/queue");
    await enqueueMarkerDispatchJob("callback-1");

    expect(queueConstructor).toHaveBeenCalledWith(
      "oghma-dev-marker-dispatch",
      expect.objectContaining({ connection: expect.anything() }),
    );
    expect(queueAdd).toHaveBeenCalledWith(
      "marker-dispatch",
      { type: "marker-dispatch", callbackId: "callback-1" },
      expect.objectContaining({
        jobId: "marker-dispatch-callback-1",
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
      }),
    );
  });

  it("uses a deterministic, removable continuation job for Marker completion", async () => {
    vi.stubEnv("QUEUE_PREFIX", "oghma-dev");

    const { enqueueMarkerCompletionJob } = await import("@/lib/queue");
    await enqueueMarkerCompletionJob("callback-1");

    expect(queueAdd).toHaveBeenCalledWith(
      "marker-complete",
      { type: "marker-complete", markerJobId: "callback-1" },
      expect.objectContaining({
        jobId: "marker-complete-callback-1",
        attempts: 3,
        removeOnComplete: true,
        removeOnFail: true,
      }),
    );
  });

  it("rejects a publish that Redis never acknowledges instead of hanging the caller", async () => {
    vi.stubEnv("QUEUE_PREFIX", "oghma-dev");
    vi.stubEnv("QUEUE_PUBLISH_TIMEOUT_MS", "20");
    // ioredis keeps an offline command pending until Redis returns
    queueAdd.mockReturnValueOnce(new Promise(() => undefined));

    const { enqueueCanvasJob, QueuePublishTimeoutError } = await import("@/lib/queue");

    await expect(
      enqueueCanvasJob("canvas-discover", { jobId: "job-1" }),
    ).rejects.toBeInstanceOf(QueuePublishTimeoutError);
  });

  it("dedupes discovery republication per execution attempt", async () => {
    vi.stubEnv("QUEUE_PREFIX", "oghma-dev");

    const { enqueueCanvasDiscoverJob } = await import("@/lib/queue");
    await enqueueCanvasDiscoverJob("job-1", "user-1", 2);

    expect(queueAdd).toHaveBeenCalledWith(
      "canvas-discover",
      { type: "canvas-discover", jobId: "job-1", userId: "user-1" },
      expect.objectContaining({
        jobId: "canvas-discover-job-1-2",
        // a retained finished job would swallow the next attempt's publication
        removeOnComplete: true,
        removeOnFail: true,
      }),
    );
  });

  it("can infer distinct prefixes from app URLs when no explicit queue prefix is set", async () => {
    vi.stubEnv("QUEUE_PREFIX", "");
    vi.stubEnv("BULLMQ_QUEUE_PREFIX", "");
    vi.stubEnv("DEPLOY_ENV", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://dev.oghmanotes.ie");

    const { CANVAS_IMPORT_QUEUE, EXTRACT_RETRY_QUEUE } = await import("@/lib/queue");

    expect(CANVAS_IMPORT_QUEUE).toBe("dev-oghmanotes-ie-canvas-import");
    expect(EXTRACT_RETRY_QUEUE).toBe("dev-oghmanotes-ie-extract-retry");
  });
});
