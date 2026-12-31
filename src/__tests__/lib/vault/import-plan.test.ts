import { describe, expect, it } from "vitest";
import { planImport, scanFile, type VaultContents } from "@/lib/vault/import-plan";

const COURSE = "00000000-0000-4000-8000-000000000001";
const WEEK = "00000000-0000-4000-8000-000000000002";

const here = (contents: Partial<VaultContents> = {}): VaultContents => ({
  folders: [
    { id: COURSE, title: "CT999-Paper-Boats", parentId: null, courseId: "42", year: "2026-2027" },
    { id: WEEK, title: "Week 2 Folding", parentId: COURSE, courseId: null, year: null },
  ],
  canvas: [{ fileId: "1234567", parentId: WEEK }],
  imported: [],
  sameName: [],
  unfinished: [],
  ...contents,
});
const note = (path: string, text: string, index = 0) => scanFile(index, path, Buffer.from(text), text);
const folding = note(
  "Uni/CT999/Notes/1. Folding.md",
  "![[crease.png]]\n\n## Source\n- [[src/canvas/files/1234567 - Folding.pdf#page=2|slides]]",
);

describe("planning a vault import", () => {
  it("puts a note and its picture beside the lecture its source came from", () => {
    const picture = scanFile(1, "Uni/CT999/attachments/crease.png", Buffer.from("png"), null);
    for (const file of planImport([folding, picture], here())) {
      expect(file).toMatchObject({
        action: "add",
        parentId: WEEK,
        folders: ["CT999-Paper-Boats", "Week 2 Folding"],
        course: { id: "42", year: "2026-2027" },
      });
    }
  });

  it("puts a note without a lecture at the top of its course", () => {
    expect(planImport([note("Uni/CT999/Notes/Overview.md", "hello")], here())[0].parentId).toBe(COURSE);
  });

  it("keeps the file's own folders when no single course matches", () => {
    const again = { id: WEEK, title: "CT999 Paper Boats", parentId: null, courseId: "43", year: "2025-2026" };
    const contents = here();
    const [twoYears] = planImport([folding], here({ folders: [...contents.folders.slice(0, 1), again] }));
    expect(twoYears).toMatchObject({ parentId: null, folders: ["Uni", "CT999", "Notes"], course: null });
  });

  it("skips what is already here and adds a changed file next to the old one", () => {
    const imported = [{ path: folding.path, hash: folding.hash }];
    const saved = scanFile(1, "Uni/CT999/files/1234567 - Folding.pdf", Buffer.from("pdf"), null);
    expect(planImport([folding, saved], here({ imported })).map((file) => file.action)).toEqual(["skip", "skip"]);

    const edited = note(folding.path, "new words");
    expect(planImport([edited], here({ imported }))[0]).toMatchObject({
      action: "add", changed: true, title: "1. Folding (updated).md",
    });
  });

  it("recognises a note imported before paths were kept, but not a different one with its name", () => {
    const sameName = [{ title: "1. Folding.md", textHash: folding.textHash ?? "", size: null }];
    expect(planImport([folding], here({ sameName }))[0].action).toBe("skip");
    expect(planImport([note(folding.path, "other")], here({ sameName }))[0].action).toBe("add");
  });

  it("adds a changed binary even when it still has the same name and size", () => {
    const path = "Notes/slides.pdf";
    const old = scanFile(0, path, Buffer.from("page A"), null);
    const next = scanFile(0, path, Buffer.from("page B"), null);
    const contents = here({
      imported: [{ path, hash: old.hash }],
      sameName: [{ title: "slides.pdf", size: old.size, textHash: "" }],
    });
    expect(planImport([next], contents)[0]).toMatchObject({
      action: "add", changed: true, title: "slides (updated).pdf",
    });
  });

  it("finishes a file an interrupted import left half done", () => {
    const imported = [{ path: folding.path, hash: folding.hash }];
    expect(planImport([folding], here({ imported, unfinished: [0] }))[0]).toMatchObject({
      action: "add", changed: false, title: "1. Folding.md",
    });
  });
});
