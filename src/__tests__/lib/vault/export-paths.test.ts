import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/database/pgsql", () => ({ default: vi.fn() }));

import sql from "@/database/pgsql";
import { buildExportPathMap, sanitizePath } from "@/lib/vault/tree-builder";

interface Row {
  note_id: string;
  parent_id: string | null;
  title: string | null;
  s3_key: string | null;
  mime_type: string | null;
  has_body: boolean;
  indexed: boolean;
  is_folder: boolean;
}

function row(note_id: string, title: string | null, overrides: Partial<Row> = {}): Row {
  return {
    note_id,
    parent_id: null,
    title,
    s3_key: null,
    mime_type: null,
    has_body: true,
    indexed: false,
    is_folder: false,
    ...overrides,
  };
}

async function exportPaths(rows: Row[]) {
  vi.mocked(sql).mockResolvedValueOnce(rows as never);
  return buildExportPathMap("user-1");
}

describe("buildExportPathMap", () => {
  beforeEach(() => {
    vi.mocked(sql).mockReset().mockResolvedValue([]);
  });

  it("adds accepted pledges without replacing a note of the same name", async () => {
    vi.mocked(sql).mockResolvedValueOnce([row("a", "Academic integrity pledges")]).mockResolvedValueOnce([{
      id: "p1", pledge: "This is my own work", accepted_at: new Date("2026-12-01T10:01:00Z"), outcome: "sent", attempt: 1,
      assignment_name: "Essay", canvas_domain: "canvas.example.edu", canvas_course_id: "7", canvas_assignment_id: "8", canvas_submission_id: "9",
    }]);
    const [note, pledges] = await buildExportPathMap("user-1");
    expect(note.path).toBe("Academic integrity pledges.md");
    expect(pledges).toMatchObject({
      path: "Academic integrity pledges (2).md",
      source: { kind: "text", text: expect.stringMatching(/Essay[\s\S]*2026-12-01T10:01[\s\S]*Sent to Canvas[\s\S]*This is my own work/) },
    });
  });

  it("never loads note bodies up front", async () => {
    await exportPaths([]);
    const [strings] = vi.mocked(sql).mock.calls[0];
    expect(Array.from(strings).join("")).not.toMatch(/\bn\.content\s*(?:,|FROM)/i);
  });

  it("gives same-titled siblings distinct paths, case-insensitively", async () => {
    const entries = await exportPaths([
      row("a", "Notes"),
      row("b", "Notes"),
      row("c", "notes"),
      row("d", "lecture.pdf", { s3_key: "files/one.pdf" }),
      row("e", "lecture.pdf", { s3_key: "files/two.pdf" }),
    ]);

    expect(entries.map((entry) => entry.path)).toEqual([
      "Notes.md",
      "Notes (2).md",
      "notes (3).md",
      "lecture.pdf",
      "lecture (2).pdf",
    ]);
  });

  it("keeps same-named sibling folders apart instead of merging them", async () => {
    const entries = await exportPaths([
      row("f1", "Week 1", { is_folder: true }),
      row("f2", "Week 1", { is_folder: true }),
      row("n1", "a", { parent_id: "f1" }),
      row("n2", "a", { parent_id: "f2" }),
    ]);

    expect(entries.map((entry) => entry.path)).toEqual(["Week 1/a.md", "Week 1 (2)/a.md"]);
  });

  it("keeps each title a single safe path segment", async () => {
    const entries = await exportPaths([
      row("a", "2024/25 plan"),
      row("b", ".."),
      row("c", ""),
      row("d", "tab\there"),
    ]);

    expect(entries.map((entry) => entry.path)).toEqual([
      "2024_25 plan.md",
      "Untitled.md",
      "Untitled (2).md",
      "tab_here.md",
    ]);
  });

  it("keeps long titles within the import's segment limit, extension and suffix included", async () => {
    const long = "x".repeat(254) + "😀" + "y".repeat(200);
    const entries = await exportPaths([
      row("f1", long, { is_folder: true }),
      row("f2", long, { is_folder: true }),
      row("a", long, { parent_id: "f1" }),
      row("b", long, { parent_id: "f1" }),
      row("c", long, { parent_id: "f1", s3_key: "files/one.pdf", has_body: false }),
    ]);

    const paths = entries.map((entry) => entry.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const path of paths) {
      expect(sanitizePath(path)).toBe(path);
      expect(path).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
    expect(paths.filter((path) => path.endsWith(".pdf"))).toHaveLength(1);
  });

  it("exports edited text from content even when the original upload is kept", async () => {
    const entries = await exportPaths([
      row("md", "Notes", { s3_key: "vault/u/j/k/notes.md" }),
      row("pdf", "slides.md", { s3_key: "vault/u/j/k/slides.pdf" }),
      row("txt", "Checklist", { s3_key: "notes/n/checklist", mime_type: "text/plain" }),
      row("empty", "Draft.md", { s3_key: "notes/n/draft.md", has_body: false }),
      row("cleared", "Essay.md", {
        s3_key: "notes/n/essay.md",
        has_body: false,
        indexed: true,
      }),
    ]);

    expect(entries).toEqual([
      { path: "Notes.md", source: { kind: "content", noteId: "md" } },
      { path: "slides.md.pdf", source: { kind: "object", s3Key: "vault/u/j/k/slides.pdf" } },
      { path: "Checklist.md", source: { kind: "content", noteId: "txt" } },
      { path: "Draft.md", source: { kind: "object", s3Key: "notes/n/draft.md" } },
      { path: "Essay.md", source: { kind: "content", noteId: "cleared" } },
    ]);
    const [strings] = vi.mocked(sql).mock.calls[0];
    expect(Array.from(strings as TemplateStringsArray).join("")).toContain(
      "extracted_text IS NOT NULL",
    );
  });

  it("restores the file extension of a renamed upload and only adds .md to text notes", async () => {
    const entries = await exportPaths([
      row("a", "Lecture 1", { s3_key: "files/abc.pdf" }),
      row("b", "Chapter 1.2"),
      row("c", "todo.txt"),
    ]);

    expect(entries.map((entry) => entry.path)).toEqual([
      "Lecture 1.pdf",
      "Chapter 1.2.md",
      "todo.txt",
    ]);
  });

  it("places notes with missing parents or parent cycles at the root rather than dropping them", async () => {
    const entries = await exportPaths([
      row("orphan", "orphan", { parent_id: "trashed-folder" }),
      row("x", "loop-a", { parent_id: "y" }),
      row("y", "loop-b", { parent_id: "x" }),
    ]);

    const paths = entries.map((entry) => entry.path).sort();
    expect(paths).toHaveLength(3);
    expect(paths).toContain("orphan.md");
    expect(paths.every((path) => !path.startsWith("/"))).toBe(true);
  });
});
