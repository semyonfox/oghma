import * as Sentry from "@sentry/node";
import { readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Envelope, ErrorEvent } from "@sentry/core";
import {
  errorTags,
  monitoringPath,
  privateDataCollection,
  routeSegments,
  sanitizeError,
  sanitizeSpan,
} from "@/lib/monitoring/privacy";
import logger from "@/lib/logger";
import { monitorOperation } from "@/lib/monitoring/operations";
import { browserEnvironment, monitoringOptions, requestTracesSampler, traceSampleRate } from "@/lib/monitoring/options";

describe("monitoring privacy", () => {
  it("keeps route structure without note IDs, share tokens, queries or fragments", () => {
    expect(
      monitoringPath(
        "https://oghmanotes.ie/api/notes/private-note?token=secret#content",
      ),
    ).toBe("/api/notes/[id]");
    expect(monitoringPath("/api/calendar/ical/private-feed-token")).toBe(
      "/api/calendar/ical/[id]",
    );
  });

  it("knows every static route segment, so only dynamic segments are masked", () => {
    const missing: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const name = entry.name;
        // route groups, parallel slots and dynamic segments never appear as literal path text
        if (!/^[([@]/.test(name) && !routeSegments.has(name)) missing.push(name);
        walk(path.join(dir, name));
      }
    };
    walk(path.join(process.cwd(), "src/app"));
    expect(missing).toEqual([]);
  });

  it("names request spans by their route template", () => {
    const span = (attributes: Record<string, string>) =>
      sanitizeSpan({ trace_id: "t", span_id: "s", name: "GET", is_segment: true, start_timestamp: 1, end_timestamp: 2, status: "ok", attributes }).name;
    expect(span({ "sentry.op": "http.server", "http.request.method": "GET", "http.route": "/api/quiz/sessions/[id]" })).toBe("GET /api/quiz/sessions/[id]");
    expect(span({ "sentry.op": "http.server", "http.request.method": "GET", "http.route": "/blog/[slug]" })).toBe("GET /blog/[slug]");
    expect(span({ "sentry.op": "http.server", "http.request.method": "GET", "http.route": "/pricing" })).toBe("GET /pricing");
    expect(monitoringPath("/api/quiz/sessions/0b9a?answer=private")).toBe("/api/quiz/sessions/[id]");
  });

  it("never samples healthchecks, netdata probes or the event stream", () => {
    const sample = requestTracesSampler(0.5);
    const context = (target: string, agent?: string) => ({
      name: "GET",
      attributes: { "http.target": target },
      normalizedRequest: { headers: agent ? { "user-agent": agent } : undefined },
      inheritOrSampleWith: (rate: number) => rate,
    });
    expect(sample(context("/api/health"))).toBe(0);
    expect(sample(context("/", "Netdata go.d.plugin/v2.13.0"))).toBe(0);
    expect(sample(context("/api/events?since=1"))).toBe(0);
    expect(sample(context("/api/healthy-notes"))).toBe(0.5);
    expect(sample(context("/api/events-log"))).toBe(0.5);
    expect(sample(context("/", "Mozilla/5.0"))).toBe(0.5);
  });

  it("keeps stack locations and trace correlation while dropping private error context", () => {
    const result = sanitizeError({
      type: undefined,
      event_id: "event",
      release: "commit",
      environment: "test",
      user: { email: "private@example.test" },
      message: "private note",
      extra: { note: "private note" },
      breadcrumbs: [{ message: "private note" }],
      request: {
        url: "/api/notes/private-id?token=private",
        data: "private note",
        headers: { Authorization: "private" },
      },
      exception: {
        values: [
          {
            type: "TypeError",
            value: "private note",
            stacktrace: {
              frames: [
                {
                  filename: "src/lib/study-map/jobs.ts",
                  function: "publishJob",
                  lineno: 40,
                  colno: 2,
                  vars: { note: "private" },
                  context_line: "private",
                },
              ],
            },
          },
        ],
      },
      contexts: {
        trace: {
          trace_id: "trace",
          span_id: "span",
          data: { note: "private" },
        },
      },
      tags: { service: "worker", operation: "study.classify", task: "study map reconciliation", errorCode: "25P03", logMessage: "worker periodic task failed", note: "private", stage: "private Notes.pdf" },
    });
    expect(JSON.stringify(result)).not.toContain("private");
    expect(result.user).toEqual({ ip_address: "0.0.0.0" });
    expect(result.exception?.values?.[0].stacktrace?.frames?.[0]).toMatchObject(
      {
        filename: "src/lib/study-map/jobs.ts",
        function: "publishJob",
        lineno: 40,
      },
    );
    expect(result.contexts?.trace?.trace_id).toBe("trace");
    expect(result.tags).toEqual({
      service: "worker",
      operation: "study.classify",
      task: "study map reconciliation",
      errorCode: "25P03",
      logMessage: "worker periodic task failed",
    });
  });

  it("keeps generated trace ids and drops ids that could carry user content", () => {
    const requestId = "0123456789abcdef0123456789abcdef";
    const shortRequestId = "0123abcd";
    const jobId = "abcdef01";
    const kept = sanitizeError({
      type: undefined,
      exception: { values: [{ type: "Error", value: "private note" }] },
      tags: { requestId, jobId },
    });
    expect(kept.tags).toEqual({ requestId, jobId });
    expect(sanitizeError({ type: undefined, tags: { requestId: shortRequestId } }).tags).toEqual({ requestId: shortRequestId });
    const dropped = sanitizeError({
      type: undefined,
      tags: { requestId: "student@example.test", jobId: "Jane's notes" },
    });
    expect(dropped.tags).toEqual({});
    expect(JSON.stringify(dropped)).not.toMatch(/student|Jane/);
  });

  it("tags untagged library and uncaught errors with their code and Redis command", () => {
    // ioredis replies carry the rejected command and its private arguments, and no code
    const reply = Object.assign(
      new Error("MISCONF Redis is unable to persist to disk, script: private-key"),
      { name: "ReplyError", command: { name: "evalsha", args: ["private-key", "private note"] } },
    );
    const event = {
      type: undefined,
      exception: { values: [{ type: "ReplyError", value: reply.message }] },
      tags: { service: "worker" },
    } satisfies ErrorEvent;
    const result = sanitizeError(event, { originalException: reply });
    expect(result.tags).toEqual({ service: "worker", errorCode: "MISCONF", redisCommand: "evalsha" });
    expect(JSON.stringify(result)).not.toContain("private");

    const disk = Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    expect(sanitizeError({ type: undefined, level: "fatal" }, { originalException: disk }).tags).toEqual({ errorCode: "ENOSPC" });
    // the leading word of an ordinary message may be user content
    expect(errorTags(new Error("JANE uploaded private.pdf"))).toEqual({});
  });

  it("keeps duration and status without SQL, payloads, URLs or span links", () => {
    const result = sanitizeSpan({
      trace_id: "trace",
      span_id: "span",
      name: "SELECT private FROM notes",
      status: "error",
      is_segment: false,
      start_timestamp: 1,
      end_timestamp: 3,
      attributes: {
        "sentry.op": "db.query",
        "db.system": "postgresql",
        "db.query.text": "private",
        "gen_ai.input.messages": "private",
        "http.request.body": "private",
        "url.full": "https://private.example",
      },
      links: [{ trace_id: "private", span_id: "private" }],
    });
    expect(JSON.stringify(result)).not.toContain("private");
    expect(result.name).toBe("db.query");
    expect(result.end_timestamp! - result.start_timestamp).toBe(2);
    expect(result.attributes["db.system"]).toBe("postgresql");
    expect(result.status).toBe("error");
  });

  it("removes request content and AI inputs at collection time", () => {
    expect(privateDataCollection.httpBodies).toEqual([]);
    expect(privateDataCollection.genAI).toEqual({
      inputs: false,
      outputs: false,
    });
    expect(privateDataCollection.queues).toBe(false);
    expect(privateDataCollection.databaseQueryData).toBe(false);
  });

  it.each(["0", "0.1", "1"])("accepts trace sample rate %s", (value) => {
    expect(traceSampleRate(value)).toBe(Number(value));
  });
  it.each(["-1", "2", "NaN", " ", ""])(
    "bounds invalid trace sample rate %s",
    (value) => {
      expect(traceSampleRate(value)).toBe(0.1);
    },
  );

  it("keeps a local worker offline even with a production DSN and label", async () => {
    vi.stubEnv("DEPLOY_ENV", undefined);
    vi.stubEnv("SENTRY_DSN", "http://public@127.0.0.1:1/1");
    vi.stubEnv("SENTRY_ENVIRONMENT", "prod");
    await import("@/lib/monitoring/worker");
    expect(Sentry.isInitialized()).toBe(false);
  });

  it("names the deployment from the host so one image serves dev and prod", () => {
    expect(browserEnvironment("dev.oghmanotes.ie")).toBe("dev");
    expect(browserEnvironment("oghmanotes.ie")).toBe("prod");
    expect(browserEnvironment("www.oghmanotes.ie")).toBe("prod");
    expect(browserEnvironment("localhost")).toBeUndefined();
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await Sentry.close(1000);
});

describe("monitored worker operations", () => {
  it("reports a caught failure without changing the thrown error or leaking content", async () => {
    const envelopes: Envelope[] = [];
    Sentry.init({
      ...monitoringOptions("worker"),
      dsn: "https://public@example.invalid/1",
      defaultIntegrations: false,
      tracesSampleRate: 1,
      transport: () => ({
        send: async (envelope) => {
          envelopes.push(envelope);
          return { statusCode: 200 };
        },
        flush: async () => true,
      }),
    });
    const noteId = "00000000-0000-4000-8000-000000000001";
    const failure = new TypeError("private document content");
    await expect(
      monitorOperation("study.classify", async () => {
        logger.error("operation failed", { error: failure });
        throw failure;
      }, { id: "1", name: "extract", data: { requestId: "0123abcd", noteId, filename: "private document content" } }),
    ).rejects.toBe(failure);
    await Sentry.flush(1000);
    const items: Array<[{ type: string }, unknown]> = [];
    for (const envelope of envelopes)
      for (const item of envelope[1]) items.push(item);
    const errors = items.filter(([header]) => header.type === "event");
    expect(errors).toHaveLength(1);
    expect(errors[0][1]).toMatchObject({
      tags: { service: "worker", operation: "study.classify", requestId: "0123abcd", job: "extract", jobId: expect.stringMatching(/^[0-9a-f]{8}$/) },
      exception: {
        values: [
          expect.objectContaining({
            type: "TypeError",
            stacktrace: {
              frames: expect.arrayContaining([
                expect.objectContaining({
                  filename: expect.stringContaining(
                    "monitoring.test.ts",
                  ),
                }),
              ]),
            },
          }),
        ],
      },
    });
    expect(JSON.stringify(envelopes)).not.toContain("private document content");
    expect(JSON.stringify(envelopes)).not.toContain(noteId);
    const spans = items.filter(([header]) => header.type === "span");
    expect(spans.map(([, payload]) => payload)).toContainEqual(
      expect.objectContaining({
        items: expect.arrayContaining([
          expect.objectContaining({ name: "study.classify", status: "error" }),
        ]),
      }),
    );
  });

  it("sends no timing for a path that is not one of our routes, and still filters the rest", async () => {
    const envelopes: Envelope[] = [];
    Sentry.init({
      ...monitoringOptions("server"),
      dsn: "https://public@example.invalid/1",
      defaultIntegrations: false,
      tracesSampleRate: 1,
      transport: () => ({
        send: async (envelope) => {
          envelopes.push(envelope);
          return { statusCode: 200 };
        },
        flush: async () => true,
      }),
    });
    const visit = (target: string) =>
      Sentry.startSpan({ name: "GET", op: "http.server", attributes: { "http.target": target, "http.request.method": "GET", "http.route": target, "private.note": "private" } }, () =>
        Sentry.startSpan({ name: `child of ${target}`, op: "db.query" }, () => undefined));
    for (const target of ["/wp-admin/setup.php", "/.env", "/api/.env", "/api/v1/users?x=1", "/notesy"]) visit(target);
    for (const target of ["/", "/notes/abc?x=1", "/api/notes/private-id", "/.well-known/assetlinks.json"]) visit(target);
    await Sentry.flush(1000);
    const sent = JSON.stringify(envelopes);
    const names = [...sent.matchAll(/"name":"(GET [^"]*)"/g)].map((match) => match[1]).sort();
    expect(names).toEqual(["GET /", "GET /.well-known/assetlinks.json", "GET /api/notes/[id]", "GET /notes/[id]"]);
    expect(sent.match(/"name":"db.query"/g)).toHaveLength(4);
    expect(sent).not.toContain("private");
  });

  it("returns successful results with monitoring disabled", async () => {
    await expect(
      monitorOperation("worker.canvas", async () => "complete"),
    ).resolves.toBe("complete");
  });
});
