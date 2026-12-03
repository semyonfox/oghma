import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { s3Send } = vi.hoisted(() => ({ s3Send: vi.fn() }));

vi.mock("@/database/pgsql", () => {
  const sqlMock = vi.fn() as unknown as { begin: ReturnType<typeof vi.fn> } & ReturnType<typeof vi.fn>;
  sqlMock.mockResolvedValue([]);
  sqlMock.begin = vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(sqlMock));
  return { default: sqlMock };
});

vi.mock("@/lib/api-error", () => ({
  parseJsonObject: async (request: Request) => request.json(),
  requireAuth: vi.fn(),
  withErrorHandler: (h: (r: NextRequest) => Promise<Response>) => h,
  ApiError: class extends Error { constructor(public statusCode: number, public userMessage: string, public internalDetails?: string) { super(userMessage); } },
}));

vi.mock("@/lib/vault/artifacts", () => ({
  lockVaultArtifacts: vi.fn().mockResolvedValue(undefined),
  VAULT_UPLOAD_MAX_BYTES: 10 * 1024 ** 3,
}));
vi.mock("@/lib/queue", () => ({ enqueueCanvasJob: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class { send = s3Send; },
  HeadObjectCommand: class { constructor(public input: unknown) {} },
}));
vi.mock("@/lib/storage/s3", () => ({
  createS3ClientConfig: vi.fn(() => ({})),
  createS3ConfigFromEnv: vi.fn(() => ({ bucket: "test" })),
}));

import sql from "@/database/pgsql";
import { requireAuth } from "@/lib/api-error";
import { enqueueCanvasJob } from "@/lib/queue";
import { POST } from "@/app/api/vault/import/start/route";

const body = (data: Record<string, unknown>) =>
  new NextRequest("http://localhost/api/vault/import/start", {
    method: "POST",
    body: JSON.stringify(data),
    headers: { "content-type": "application/json" },
  });

function queryText(call: unknown[]): string {
  const [strings] = call;
  return Array.isArray(strings) ? strings.join("?") : "";
}

let activeJobs: Array<{ id: string }>[] = [];

describe("POST /api/vault/import/start", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    activeJobs = [];
    vi.mocked(sql).mockReset().mockImplementation(async (strings) => {
      const text = Array.isArray(strings) ? strings.join('') : '';
      if (text.includes('SELECT reserved_bytes')) return [{ reserved_bytes: '12' }];
      if (text.includes('SELECT id FROM app.canvas_import_jobs')) return activeJobs.shift() ?? [];
      if (text.includes('SELECT id FROM app.vault_artifacts')) return [{ id: 'reservation' }];
      if (text.includes('INSERT INTO app.canvas_import_jobs')) return [{ id: 'new' }];
      return [];
    });
    vi.mocked(sql.begin)
      .mockReset()
      // postgres 4.2 types begin as (options, cb) too, so take the callback from the end
      .mockImplementation((async (...args: unknown[]) => {
        const transactionCallback = args.at(-1);
        if (typeof transactionCallback !== "function") {
          throw new TypeError("expected a transaction callback");
        }
        return transactionCallback(sql);
      }) as never);
    vi.mocked(enqueueCanvasJob).mockReset().mockResolvedValue(undefined);
    vi.mocked(requireAuth).mockResolvedValue({ user_id: "u1" } as never);
    process.env.STORAGE_BUCKET = "test";
    s3Send.mockResolvedValue({
      ContentLength: 12,
      Metadata: { "expected-size": "12" },
    } as never);
  });

  afterEach(() => {
    delete process.env.STORAGE_BUCKET;
  });

  it("rejects an object whose final size differs from the authorized upload", async () => {
    s3Send.mockResolvedValueOnce({
      ContentLength: 13,
      Metadata: { "expected-size": "12" },
    } as never);
    await expect(POST(body({ s3Key: "vault-uploads/u1/abc/x.zip" }))).rejects.toMatchObject({ statusCode: 400 });
    expect(sql.begin).not.toHaveBeenCalled();
  });

  it("treats an object it cannot read as not uploaded", async () => {
    s3Send.mockRejectedValueOnce(new Error("NotFound"));
    await expect(POST(body({ s3Key: "vault-uploads/u1/abc/x.zip" }))).rejects.toMatchObject({
      statusCode: 400,
      userMessage: "Uploaded zip was not found",
    });
    expect(sql.begin).not.toHaveBeenCalled();
  });

  it("frees the active slot from a job whose worker stopped before checking it", async () => {
    await POST(body({ s3Key: "vault-uploads/u1/abc/x.zip" }));

    const texts = vi.mocked(sql).mock.calls.map(queryText);
    const expire = texts.findIndex((text) => text.includes("INTERVAL '30 minutes'"));
    const active = texts.findIndex((text) => text.includes("SELECT id FROM app.canvas_import_jobs"));
    expect(expire).toBeGreaterThanOrEqual(0);
    expect(expire).toBeLessThan(active);
  });

  it("returns 409 when active import exists", async () => {
    activeJobs = [[{ id: "existing" }]];
    const res = await POST(body({ s3Key: "vault-uploads/u1/abc/x.zip" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ activeJobId: "existing" });
  });

  it("returns the active job after a concurrent insert hits the unique constraint", async () => {
    activeJobs = [[], [{ id: "concurrent" }]];
    (sql as unknown as { begin: ReturnType<typeof vi.fn> }).begin.mockRejectedValueOnce({ code: "23505" });

    const res = await POST(body({ s3Key: "vault-uploads/u1/abc/x.zip" }));

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ activeJobId: "concurrent" });
  });

  it("starts immediately when no active job", async () => {
    const res = await POST(body({ s3Key: "vault-uploads/u1/abc/x.zip" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ jobId: "new" });
    expect(enqueueCanvasJob).toHaveBeenCalledWith(
      "vault-import",
      {
        jobId: "new",
        userId: "u1",
        s3Key: "vault-uploads/u1/abc/x.zip",
      },
      { attempts: 1 },
    );
  });

  it("starts when force=true even if active job exists", async () => {
    activeJobs = [[{ id: "existing" }]];
    const res = await POST(body({ s3Key: "vault-uploads/u1/abc/x.zip", force: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ jobId: "new" });
  });

  it("does not start an import for another user's upload prefix", async () => {
    await expect(
      POST(body({ s3Key: "vault-uploads/u2/abc/x.zip" })),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(s3Send).not.toHaveBeenCalled();
    expect(enqueueCanvasJob).not.toHaveBeenCalled();
  });

  it("marks the durable job failed when queue publication fails", async () => {
    vi.mocked(enqueueCanvasJob).mockRejectedValueOnce(
      new Error("queue unavailable"),
    );

    await expect(
      POST(body({ s3Key: "vault-uploads/u1/abc/x.zip" })),
    ).rejects.toThrow("queue unavailable");

    const cleanupCall = vi
      .mocked(sql)
      .mock.calls.find((call) => queryText(call).includes("SET status = 'failed'"));
    expect(cleanupCall).toBeDefined();
    expect(cleanupCall).toContain("new");
  });
});
