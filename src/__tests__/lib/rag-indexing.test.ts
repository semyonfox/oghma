import { beforeEach, describe, expect, it, vi } from "vitest";

const { sqlMock, txMock } = vi.hoisted(() => {
  const tx = vi.fn();
  const sql = vi.fn() as ReturnType<typeof vi.fn> & {
    begin: ReturnType<typeof vi.fn>;
  };
  sql.begin = vi.fn(async (callback: (tx: ReturnType<typeof vi.fn>) => unknown) => {
    return await callback(tx);
  });
  return { sqlMock: sql, txMock: tx };
});

vi.mock("@/database/pgsql", () => ({
  default: sqlMock,
  afterDatabaseCommit: (effect: () => Promise<void>) => effect(),
  afterDatabaseRollback: () => undefined,
}));

vi.mock("@/lib/rag/embeddings", () => ({
  embedChunks: vi.fn(),
}));

vi.mock("@/lib/qdrant", () => ({
  deleteChunkVectors: vi.fn(),
  setChunkVectorsSearchable: vi.fn(),
  upsertChunkVectors: vi.fn(),
}));

import { embedChunks } from "@/lib/rag/embeddings";
import {
  deleteChunkVectors,
  setChunkVectorsSearchable,
  upsertChunkVectors,
} from "@/lib/qdrant";
import {
  NoteChangedDuringIndexError,
  normalizeChunksForIndexing,
  replaceNoteEmbeddings,
} from "@/lib/rag/indexing";

describe("normalizeChunksForIndexing", () => {
  it("drops blank chunks and keeps first-seen order", () => {
    const out = normalizeChunksForIndexing([
      "",
      "  ",
      "alpha",
      "beta",
      "alpha",
      "\n\tbeta\n",
      "gamma",
    ]);

    expect(out).toEqual(["alpha", "beta", "gamma"]);
  });

  it("removes nul bytes before storing chunks", () => {
    const out = normalizeChunksForIndexing(["alpha\u0000 beta", "\u0000"]);

    expect(out).toEqual(["alpha beta"]);
  });
});

describe("replaceNoteEmbeddings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sqlMock.mockReset();
    txMock.mockReset();
    sqlMock.mockImplementation(async () => []);
    sqlMock.begin.mockReset();
    sqlMock.begin.mockImplementation(
      async (callback: (tx: ReturnType<typeof vi.fn>) => unknown) =>
        await callback(txMock),
    );
    vi.mocked(deleteChunkVectors).mockResolvedValue(undefined);
    vi.mocked(setChunkVectorsSearchable).mockResolvedValue(undefined);
    vi.mocked(upsertChunkVectors).mockResolvedValue(undefined);
  });

  it("stores chunk rows in Postgres and linked vectors in Qdrant", async () => {
    txMock
      .mockResolvedValueOnce([{ note_id: "note-1" }])
      .mockResolvedValueOnce([{ id: "old-chunk" }])
      .mockResolvedValueOnce([]);
    vi.mocked(embedChunks).mockResolvedValueOnce([
      { chunk: "alpha", vector: [0.1, 0.2] },
      { chunk: "beta", vector: [0.3, 0.4] },
    ]);

    const count = await replaceNoteEmbeddings(
      "note-1",
      "user-1",
      ["alpha", "beta"],
    );

    expect(count).toBe(2);
    // the vector for each text must land on the id that text was stored under;
    // the ids are minted before the insert rather than read back from it
    const insert = txMock.mock.calls.find(([strings]) =>
      (strings as TemplateStringsArray).join(" ").includes("INSERT INTO app.chunks"),
    );
    const [, ids, documentIds, userIds, texts] = insert as [
      TemplateStringsArray, string[], string[], string[], string[],
    ];
    const update = txMock.mock.calls.find(([strings]) =>
      (strings as TemplateStringsArray).join(" ").includes("UPDATE app.quiz_questions"),
    );
    expect(update?.slice(1)).toEqual([["old-chunk"], ids, "user-1"]);
    const dropped = txMock.mock.calls.find(([strings]) =>
      (strings as TemplateStringsArray).join(" ").includes("DELETE FROM app.quiz_questions"),
    );
    expect(dropped?.slice(1)).toEqual(["user-1", ["old-chunk"]]);
    const removed = txMock.mock.calls.find(([strings]) =>
      (strings as TemplateStringsArray).join(" ").includes("DELETE FROM app.chunks"),
    );
    expect(removed?.slice(1)).toEqual(["user-1", ["old-chunk"]]);
    expect(documentIds).toEqual(["note-1", "note-1"]);
    expect(userIds).toEqual(["user-1", "user-1"]);
    expect(texts).toEqual(["alpha", "beta"]);
    expect(new Set(ids).size).toBe(2);
    expect(upsertChunkVectors).toHaveBeenCalledWith([
      { chunkId: ids[0], documentId: "note-1", userId: "user-1", vector: [0.1, 0.2] },
      { chunkId: ids[1], documentId: "note-1", userId: "user-1", vector: [0.3, 0.4] },
    ]);
    expect(deleteChunkVectors).toHaveBeenCalledWith(["old-chunk"]);
  });

  it("removes newly inserted chunks if Qdrant upsert fails", async () => {
    txMock
      .mockResolvedValueOnce([{ note_id: "note-1" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    vi.mocked(embedChunks).mockResolvedValueOnce([
      { chunk: "alpha", vector: [0.1, 0.2] },
    ]);
    vi.mocked(upsertChunkVectors).mockRejectedValueOnce(
      new Error("qdrant unavailable"),
    );

    await expect(
      replaceNoteEmbeddings("note-1", "user-1", ["alpha"]),
    ).rejects.toThrow("qdrant unavailable");

    const [, insertedIds] = txMock.mock.calls[2] as [TemplateStringsArray, string[]];
    expect(deleteChunkVectors).toHaveBeenCalledWith(insertedIds);
  });

  it("journals partial vector writes when rollback cleanup also fails", async () => {
    txMock.mockResolvedValueOnce([{ note_id: "note-1" }])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    vi.mocked(embedChunks).mockResolvedValueOnce([{ chunk: "alpha", vector: [0.1, 0.2] }]);
    vi.mocked(upsertChunkVectors).mockRejectedValueOnce(new Error("write timed out"));
    vi.mocked(deleteChunkVectors).mockRejectedValueOnce(new Error("delete timed out"));
    await expect(replaceNoteEmbeddings("note-1", "user-1", ["alpha"])).rejects.toThrow("write timed out");
    const [, insertedIds] = txMock.mock.calls[2] as [TemplateStringsArray, string[]];
    const journal = sqlMock.mock.calls.find(([strings]) =>
      (strings as TemplateStringsArray).join(" ").includes("INSERT INTO app.note_deletion_cleanup_tasks"));
    expect(journal?.slice(1)).toEqual(["user-1", insertedIds]);
  });

  it("journals old chunk ids when wiping a note and Qdrant is down", async () => {
    txMock
      .mockResolvedValueOnce([{ note_id: "note-1" }])
      .mockResolvedValueOnce([{ id: "old-chunk" }]);
    vi.mocked(deleteChunkVectors).mockRejectedValueOnce(new Error("qdrant down"));

    await expect(replaceNoteEmbeddings("note-1", "user-1", [" "])).resolves.toBe(0);

    const journal = sqlMock.mock.calls.find(([strings]) =>
      (strings as TemplateStringsArray).join(" ").includes("INSERT INTO app.note_deletion_cleanup_tasks"),
    );
    expect(journal?.slice(1)).toEqual(["user-1", ["old-chunk"]]);
    expect(embedChunks).not.toHaveBeenCalled();
  });

  it("deletes old chunk vectors when there is no replacement content", async () => {
    txMock
      .mockResolvedValueOnce([{ note_id: "note-1" }])
      .mockResolvedValueOnce([{ id: "old-chunk" }]);

    const count = await replaceNoteEmbeddings("note-1", "user-1", [" "]);

    expect(count).toBe(0);
    expect(embedChunks).not.toHaveBeenCalled();
    expect(deleteChunkVectors).toHaveBeenCalledWith(["old-chunk"]);
    const dropped = txMock.mock.calls.find(([strings]) =>
      (strings as TemplateStringsArray).join(" ").includes("DELETE FROM app.quiz_questions"),
    );
    expect(dropped?.slice(1)).toEqual(["user-1", ["old-chunk"]]);
  });

  it("does not publish chunks read from an older version of the note", async () => {
    vi.mocked(embedChunks).mockResolvedValueOnce([
      { chunk: "Version A", vector: [0.1, 0.2] },
    ]);
    txMock.mockResolvedValueOnce([{ note_id: "note-1", updated_at: "t2" }]);

    await expect(
      replaceNoteEmbeddings("note-1", "user-1", ["Version A"], "t1"),
    ).rejects.toBeInstanceOf(NoteChangedDuringIndexError);

    const queries = txMock.mock.calls.map(([strings]) =>
      (strings as TemplateStringsArray).join(" "),
    );
    expect(queries.some((query) => query.includes("INSERT INTO app.chunks"))).toBe(false);
    expect(queries.some((query) => query.includes("DELETE FROM app.chunks"))).toBe(false);
    expect(upsertChunkVectors).not.toHaveBeenCalled();
  });

  it("does not insert chunks when Trash has locked and hidden the note", async () => {
    txMock.mockResolvedValueOnce([]);
    vi.mocked(embedChunks).mockResolvedValueOnce([
      { chunk: "alpha", vector: [0.1, 0.2] },
    ]);

    await expect(
      replaceNoteEmbeddings("note-1", "user-1", ["alpha"]),
    ).resolves.toBe(0);

    const queries = txMock.mock.calls.map(([strings]) =>
      (strings as TemplateStringsArray).join(" "),
    );
    expect(queries[0]).toMatch(/deleted_at IS NULL[\s\S]*FOR UPDATE/);
    expect(queries.some((query) => query.includes("INSERT INTO app.chunks"))).toBe(
      false,
    );
    expect(upsertChunkVectors).not.toHaveBeenCalled();
  });
});
