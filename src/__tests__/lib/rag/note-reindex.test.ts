import { beforeEach, describe, expect, it, vi } from "vitest";

const { sqlMock, replaceNoteEmbeddings } = vi.hoisted(() => ({
  sqlMock: vi.fn(),
  replaceNoteEmbeddings: vi.fn().mockResolvedValue(1),
}));

vi.mock("@/database/pgsql", () => ({ default: sqlMock }));
vi.mock("@/lib/rag/indexing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/rag/indexing")>();
  return { ...actual, replaceNoteEmbeddings };
});
vi.mock("@/lib/queue", () => ({
  enqueueNoteReindexJob: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { NoteChangedDuringIndexError } from "@/lib/rag/indexing";
import { enqueueNoteReindexJob } from "@/lib/queue";
import { reindexNote } from "@/lib/rag/note-reindex";

const CONTENT = "# Title\n\nSome body text worth indexing.";
const STAMP = "2026-10-10 14:00:00.123456+00";

function noteRow(overrides: Partial<{ extracted_text: string | null }> = {}) {
  return { content: CONTENT, extracted_text: null, updated_at: STAMP, ...overrides };
}

describe("reindexNote", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sqlMock.mockResolvedValue([]);
  });

  it("reports a missing note without touching the index", async () => {
    await expect(reindexNote("note-1", "user-1")).resolves.toBe("missing");
    expect(replaceNoteEmbeddings).not.toHaveBeenCalled();
  });

  it("skips the embedding call when the index already matches the content", async () => {
    sqlMock.mockResolvedValueOnce([
      noteRow({ extracted_text: CONTENT }),
    ]).mockResolvedValueOnce([{ note_id: "note-1" }]);

    await expect(reindexNote("note-1", "user-1")).resolves.toBe("unchanged");
    expect(replaceNoteEmbeddings).not.toHaveBeenCalled();
  });

  it("embeds the current content and stamps the row it read", async () => {
    sqlMock
      .mockResolvedValueOnce([noteRow()])
      .mockResolvedValueOnce([{ note_id: "note-1" }]);

    await expect(reindexNote("note-1", "user-1")).resolves.toBe("indexed");
    expect(replaceNoteEmbeddings).toHaveBeenCalledWith(
      "note-1",
      "user-1",
      expect.arrayContaining([expect.stringContaining("Some body text")]),
      STAMP,
    );
    // the UPDATE is fenced on the exact updated_at that was read
    expect(sqlMock.mock.calls[1].slice(1)).toContain(STAMP);
    expect(enqueueNoteReindexJob).not.toHaveBeenCalled();
  });

  it("requeues itself when the note changed while embeddings were built", async () => {
    sqlMock.mockResolvedValueOnce([noteRow()]).mockResolvedValueOnce([]);

    await expect(reindexNote("note-1", "user-1")).resolves.toBe("stale");
    expect(enqueueNoteReindexJob).toHaveBeenCalledWith("note-1", "user-1");
  });

  it("keeps numbers and one-letter words in the stored search text", async () => {
    const content = "Layer 7 has a cost of 3.14.";
    sqlMock
      .mockResolvedValueOnce([{ content, extracted_text: null, updated_at: STAMP }])
      .mockResolvedValueOnce([{ note_id: "note-1" }]);

    await expect(reindexNote("note-1", "user-1")).resolves.toBe("indexed");

    const stamped = sqlMock.mock.calls[1].slice(1);
    expect(stamped).toContain(content);
    expect(replaceNoteEmbeddings).toHaveBeenCalledWith(
      "note-1",
      "user-1",
      expect.arrayContaining([expect.stringContaining(content)]),
      STAMP,
    );
  });

  it("re-embeds when a number changes from 7 to 8", async () => {
    const after = "Layer 8 has a cost of 3.14.";
    sqlMock
      .mockResolvedValueOnce([{
        content: after,
        // the search text previously stored for "Layer 7 has a cost of 3.14."
        extracted_text: "Layer has cost of",
        updated_at: STAMP,
      }])
      .mockResolvedValueOnce([{ note_id: "note-1" }]);

    await expect(reindexNote("note-1", "user-1")).resolves.toBe("indexed");
    expect(replaceNoteEmbeddings).toHaveBeenCalledWith(
      "note-1",
      "user-1",
      expect.arrayContaining([expect.stringContaining(after)]),
      STAMP,
    );
    expect(sqlMock.mock.calls[1].slice(1)).toContain(after);
  });

  it("requeues without stamping when the publish sees a newer version", async () => {
    sqlMock.mockResolvedValueOnce([noteRow()]);
    vi.mocked(replaceNoteEmbeddings).mockRejectedValueOnce(new NoteChangedDuringIndexError());

    await expect(reindexNote("note-1", "user-1")).resolves.toBe("stale");

    expect(replaceNoteEmbeddings).toHaveBeenCalledWith(
      "note-1",
      "user-1",
      expect.any(Array),
      STAMP,
    );
    expect(enqueueNoteReindexJob).toHaveBeenCalledWith("note-1", "user-1");
    expect(sqlMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a link target", "See [the spec](https://example.test/v1)", "See [the spec](https://example.test/v2)"],
    ["a generic type", "Use a List<Integer> here", "Use a List<String> here"],
    ["an ordered-list number", "7. Graphs", "8. Graphs"],
  ])("re-embeds when %s changes and keeps it in the search text", async (_label, before, after) => {
    sqlMock
      .mockResolvedValueOnce([{ content: after, extracted_text: before, updated_at: STAMP }])
      .mockResolvedValueOnce([{ note_id: "note-1" }]);

    await expect(reindexNote("note-1", "user-1")).resolves.toBe("indexed");
    expect(replaceNoteEmbeddings).toHaveBeenCalledWith(
      "note-1",
      "user-1",
      expect.arrayContaining([expect.stringContaining(after)]),
      STAMP,
    );
    expect(sqlMock.mock.calls[1].slice(1)).toContain(after);
  });
});
