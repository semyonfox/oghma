import { beforeEach, describe, expect, it, vi } from "vitest";
import winston from "winston";
import { PassThrough } from "node:stream";
import logger from "@/lib/logger";
import type { StoreProvider } from "@/lib/storage/base";

const mocks = vi.hoisted(() => {
  const tx = vi.fn();
  const sql = Object.assign(vi.fn(), {
    begin: vi.fn(async (callback: (transaction: typeof tx) => unknown) =>
      callback(tx),
    ),
  });
  return { sql, tx };
});

vi.mock("@/database/pgsql", () => ({ default: mocks.sql }));

import { persistVaultSourceFile, processVaultImport } from "@/lib/vault/import-worker";

function queryText(call: unknown[]): string {
  return (call[0] as TemplateStringsArray).join(" ");
}

function createStorageMock() {
  return {
    putObject: vi
      .fn<StoreProvider["putObject"]>()
      .mockResolvedValue(undefined),
    deleteObject: vi
      .fn<StoreProvider["deleteObject"]>()
      .mockResolvedValue(undefined),
  };
}

function input(storage: ReturnType<typeof createStorageMock>) {
  return {
    storage,
    userId: "user-1",
    title: "lecture.pdf",
    parentId: null,
    s3Key: "vault/user-1/job-1/lecture.pdf",
    content: "",
    mimeType: "application/pdf",
    buffer: Buffer.from("pdf"),
    claim: { jobId: "job-1", token: "claim-1" },
    entry: { archive: "archive-1", index: 0 },
    vaultPath: "Week 1/lecture.pdf",
    course: null,
  };
}

describe("persistVaultSourceFile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tx.mockReset();
  });

  it("commits note, tree item, and attachment through one transaction", async () => {
    const storage = createStorageMock();
    mocks.tx
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: "job-1" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          note_id: "note-1",
          user_id: "user-1",
          title: "lecture.pdf",
          content: "",
          is_folder: false,
          s3_key: "vault/user-1/job-1/lecture.pdf",
          created_at: new Date(),
          updated_at: new Date(),
        },
      ])
      .mockResolvedValue([]);

    await expect(persistVaultSourceFile(input(storage))).resolves.toMatchObject({
      noteId: expect.any(String),
      finished: false,
    });

    expect(storage.putObject).toHaveBeenCalledOnce();
    expect(mocks.sql.begin).toHaveBeenCalledOnce();
    const queries = mocks.tx.mock.calls.map(queryText);
    for (const table of ["notes", "tree_items", "attachments", "vault_import_entries", "vault_import_items"]) {
      expect(queries.filter((query) => query.includes(`INSERT INTO app.${table} `))).toHaveLength(1);
    }
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });

  it("removes the uploaded object when the relational transaction fails", async () => {
    const relationalError = new Error("attachment insert failed");
    const storage = createStorageMock();
    mocks.tx
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: "job-1" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          note_id: "note-1",
          user_id: "user-1",
          title: "lecture.pdf",
          content: "",
          is_folder: false,
          s3_key: "vault/user-1/job-1/lecture.pdf",
          created_at: new Date(),
          updated_at: new Date(),
        },
      ])
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(relationalError);

    await expect(persistVaultSourceFile(input(storage))).rejects.toBe(
      relationalError,
    );
    expect(storage.deleteObject).toHaveBeenCalledWith(
      "vault/user-1/job-1/lecture.pdf",
    );
  });
  it("does not expose private job or exception text when an import fails", async () => {
    const stream = new PassThrough(); let output = "";
    stream.on("data", (data: Buffer) => { output += data.toString(); });
    const transport = new winston.transports.Stream({ stream, format: winston.format.json() });
    logger.add(transport);
    const error = new Error("private note email@example.test");
    mocks.sql.mockRejectedValueOnce(error).mockResolvedValueOnce([]);
    await expect(processVaultImport({ jobId: "private-job", userId: "private-user", s3Key: "vault/private-note.pdf" })).rejects.toBe(error);
    await new Promise<void>((resolve) => setImmediate(resolve));
    logger.remove(transport); stream.end();
    expect(output).toContain('"message":"vault import failed"');
    expect(output).not.toMatch(/private|email|timestamp|stack|traceId/);
  });

});
