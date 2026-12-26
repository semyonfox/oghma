import { afterEach, describe, it, expect, vi } from "vitest";
import winston from "winston";
import { PassThrough } from "node:stream";
import { captureException } from "@sentry/core";
import logger, { redactSensitive } from "@/lib/logger";
import { ApiError } from "@/lib/api-errors";
import { withJobTrace, withTrace } from "@/lib/trace";
// stands in for the rotating file transport, which writes through a public
// logStream and never listens for that stream's errors
vi.mock("winston-daily-rotate-file", async () => {
  const winston = (await import("winston")).default;
  const Transport = (await import("winston-transport")).default;
  const { PassThrough } = await import("node:stream");
  class DailyRotateFile extends Transport {
    logStream = new PassThrough();
    log(_info: unknown, next: () => void) {
      next();
    }
  }
  Object.assign(winston.transports, { DailyRotateFile });
  return { default: DailyRotateFile };
});

vi.mock("@sentry/core", () => ({ captureException: vi.fn() }));

async function logged(write: () => void): Promise<Record<string, unknown>> {
  const stream = new PassThrough(); let output = "";
  stream.on("data", (data: Buffer) => { output += data.toString(); });
  const transport = new winston.transports.Stream({ stream, format: winston.format.json() });
  logger.add(transport);
  write();
  await new Promise<void>((resolve) => setImmediate(resolve));
  logger.remove(transport); stream.end();
  return JSON.parse(output);
}

class PostgresError extends Error {
  code = "25P03";
}

describe("operational diagnostics privacy", () => {
  it("drops text, stacks, identifiers, symbols and arbitrary nested fields", () => {
    const result = redactSensitive.transform({
      level: "error", message: "private note student@example.test /notes/private-id", statusCode: 503,
      userId: "private-id", emailHash: "identity-hash", traceId: "trace-id", stack: "private stack", internal: "secret token",
      user: { name: "private name", email: "private@example.test" },
      [Symbol.for("splat")]: ["private interpolation"], [Symbol.for("message")]: "private cached serialization",
    });
    expect(result).toEqual({ level: "error", [Symbol.for("level")]: "error", message: "operation_failed", service: "oghmanotes", statusClass: "5xx" });
    expect(JSON.stringify(result)).not.toMatch(/private|secret|trace|hash|email|stack/);
  });
  it("stamps request lines with the request id and keeps route, status and timing", async () => {
    const id = "0123456789abcdef0123456789abcdef";
    const line = await withTrace(() => logged(() => logger.info("request completed", {
      method: "GET", route: "/api/notes/[id]", status: 404, durationMs: 12.4, url: "/api/notes/private?token=secret",
    })), id);
    expect(line).toEqual({ level: "info", message: "request completed", service: "oghmanotes", method: "GET", route: "/api/notes/[id]", status: 404, statusClass: "4xx", durationMs: 12, requestId: id });
  });
  it("stamps worker lines with the job id and drops a raw path passed as a route", async () => {
    const line = await withJobTrace(() => logged(() => logger.info("job completed", { operation: "worker.canvas", route: "/api/notes/private title" })));
    expect(line).toMatchObject({ operation: "worker.canvas", jobId: expect.stringMatching(/^[0-9a-f]{8}$/) });
    expect(line).not.toHaveProperty("route");
  });
  it("says which request, job, attempt and rows a worker line is about, and nothing else from the message", async () => {
    const noteId = "00000000-0000-4000-8000-000000000001";
    const line = await withJobTrace(() => logged(() => logger.warn("file has no text", {
      stage: "no converter available", source: "skipped", fileType: "Private Essay.docx", queue: "student@example.test",
      markerJobId: "Private Essay.docx", filename: "Private Essay.docx", userId: noteId,
    })), {
      id: "queue-1", name: "extract", attemptsMade: 1,
      data: { type: "extract", noteId, jobId: "Private title", requestId: "0123abcd", s3Key: "private.docx", filename: "Private Essay.docx" },
    });
    expect(line).toEqual({
      level: "warn", message: "file has no text", service: "oghmanotes", stage: "no converter available", source: "skipped",
      job: "extract", attempt: 2, noteId, requestId: "0123abcd", jobId: expect.stringMatching(/^[0-9a-f]{8}$/),
    });
  });
  it("logs an expected failure as a warning without a crash report", async () => {
    vi.mocked(captureException).mockClear();
    const line = await logged(() => logger.error("vault import failed", { error: new ApiError(422, "The ZIP is damaged") }));
    expect(line).toMatchObject({ level: "warn", errorType: "ApiError" });
    expect(captureException).not.toHaveBeenCalled();
  });
  it("keeps the duplicate-account security category without identity", () => {
    const result = redactSensitive.transform({ level: "error", message: "private identity", category: "duplicate_account_detected", user_ids: ["private-user"], emailHash: "private-hash" });
    expect(result).toMatchObject({ message: "duplicate_account_detected" });
    expect(JSON.stringify(result)).not.toContain("private");
  });
  it("sanitizes actual transport output instead of only metadata helpers", async () => {
    const stream = new PassThrough(); let output = "";
    stream.on("data", (data: Buffer) => { output += data.toString(); });
    const transport = new winston.transports.Stream({ stream, format: winston.format.json() });
    logger.add(transport);
    logger.error("private fixture email@example.test", { error: new Error("private note"), user_ids: ["private-id"], [Symbol.for("splat")]: ["secret"] });
    await new Promise<void>((resolve) => setImmediate(resolve));
    logger.remove(transport); stream.end();
    expect(output).toContain("operation_failed"); expect(output).not.toMatch(/private|secret|email|user_ids|traceId|timestamp|stack/);
  });
  it("keeps the fixed message, task and error class and code so a failure can be traced", async () => {
    const error = new PostgresError("terminating connection for student@example.test");
    const output = await logged(() => logger.error("worker periodic task failed", { task: "study map reconciliation", error, durationMs: 31_250.4, statusCode: 500 }));
    expect(output).toEqual({
      level: "error", message: "worker periodic task failed", service: "oghmanotes", task: "study map reconciliation",
      errorType: "PostgresError", errorCode: "25P03", durationMs: 31_250, statusClass: "5xx",
    });
    expect(captureException).toHaveBeenLastCalledWith(error, {
      tags: { task: "study map reconciliation", errorCode: "25P03", logMessage: "worker periodic task failed" },
    });
  });
  it("strips a positional error's text from the message and still reports the real exception", async () => {
    const error = Object.assign(new Error("private note body"), { code: "ECONNRESET" });
    const output = await logged(() => logger.error("cache set failed", error));
    expect(output).toMatchObject({ message: "cache set failed", errorType: "Error", errorCode: "ECONNRESET" });
    expect(JSON.stringify(output)).not.toContain("private");
    expect(captureException).toHaveBeenLastCalledWith(error, expect.anything());
  });
  it("keeps a Redis reply's error prefix and command but not its arguments", async () => {
    const error = Object.assign(new Error("MISCONF unable to persist, script: private-key"), { command: { name: "eval", args: ["private-key"] } });
    const output = await logged(() => logger.error("worker queue error", { error }));
    expect(output).toMatchObject({ message: "worker queue error", errorCode: "MISCONF", redisCommand: "eval" });
    expect(JSON.stringify(output)).not.toContain("private");
    expect(captureException).toHaveBeenLastCalledWith(error, {
      tags: { errorCode: "MISCONF", redisCommand: "eval", logMessage: "worker queue error" },
    });
  });
  it("strips a plain object's message that winston appends", async () => {
    const output = await logged(() => logger.error("redis connection error", { message: "Private lecture notes.pdf" }));
    expect(output).toEqual({ level: "error", message: "redis connection error", service: "oghmanotes" });
    expect(captureException).toHaveBeenLastCalledWith(expect.any(Error), { tags: { logMessage: "redis connection error" } });
  });
  it("drops names and codes that could carry user content", () => {
    const result = redactSensitive.transform({
      level: "warn", message: "Lecture 3 notes.pdf for jane@example.test", task: "Jane's Notes.pdf", stage: "x".repeat(81),
      code: "private code with spaces", durationMs: Number.NaN,
    });
    expect(result).toEqual({ level: "warn", [Symbol.for("level")]: "warn", message: "operation_warning", service: "oghmanotes" });
  });

  it("sends the active request id to Sentry and ignores one supplied by the caller", async () => {
    const id = "0123456789abcdef0123456789abcdef";
    const error = new Error("private note");
    await withTrace(() => logged(() => logger.error("request failed", {
      error, requestId: "student@example.test", jobId: "spoofed",
    })), id);
    expect(captureException).toHaveBeenLastCalledWith(error, {
      tags: { logMessage: "request failed", requestId: id },
    });
  });

  it("sends the active job id to Sentry and ignores one supplied by the caller", async () => {
    const error = new Error("private note");
    await withJobTrace(() => logged(() => logger.error("job failed", { error, jobId: "Jane's notes" })));
    const tags = vi.mocked(captureException).mock.lastCall?.[1] as { tags: { jobId?: string; logMessage?: string } };
    expect(tags.tags.logMessage).toBe("job failed");
    expect(tags.tags.jobId).toMatch(/^[0-9a-f]{8}$/);
    expect(JSON.stringify(tags)).not.toMatch(/private|Jane|spoofed/);
  });
});

describe("production log file", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("drops the file copy instead of crashing when the disk is full", async () => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv("NODE_ENV", "production");
    const logger = (await import("@/lib/logger")).default;
    const { default: DailyRotateFile } = await import("winston-daily-rotate-file");
    const file = logger.transports.find((transport) => transport instanceof DailyRotateFile);
    if (!(file instanceof DailyRotateFile)) throw new Error("file transport missing");
    const full = Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });

    // an 'error' event with no listener throws here, which killed the worker
    file.logStream.emit("error", full);
    file.logStream.emit("error", full);

    expect(logger.transports).not.toContain(file);
    expect(logger.transports).toHaveLength(1);
    expect(captureException).toHaveBeenCalledExactlyOnceWith(full, { tags: { errorCode: "ENOSPC" } });
  });
});
