import { beforeEach, describe, expect, it, vi } from "vitest";

const { sqlMock } = vi.hoisted(() => ({
  sqlMock: Object.assign(vi.fn(), { begin: vi.fn() }),
}));

vi.mock("@/database/pgsql", () => ({ default: sqlMock }));

import { findOrCreateNote } from "@/lib/canvas/import-notes";

const USER = "11111111-1111-4111-8111-111111111111";
const FOLDER = "22222222-2222-4222-8222-222222222222";
const SOURCE = "33333333-3333-4333-8333-333333333333";

describe("findOrCreateNote direct companions", () => {
  beforeEach(() => {
    sqlMock.mockReset();
    sqlMock.begin.mockReset();
  });

  it("does not return an ordinary same-titled note for a direct upload", async () => {
    sqlMock.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(" ");
      if (!text.includes("SELECT n.note_id")) return [];
      if (!text.includes("n.extracted_from_note_id =")) return [{ note_id: "user-essay" }];
      return values.includes(SOURCE) ? [{ note_id: "companion" }] : [{ note_id: "user-essay" }];
    });

    await expect(
      findOrCreateNote(USER, "essay.md", FOLDER, { extractedFromNoteId: SOURCE }),
    ).resolves.toEqual({ noteId: "companion", created: false });
  });

  it("still matches a canvas note when no source file is named", async () => {
    sqlMock.mockResolvedValue([{ note_id: "canvas-essay" }]);

    await expect(
      findOrCreateNote(USER, "essay.md", FOLDER, { canvasImportId: "import-1" }),
    ).resolves.toEqual({ noteId: "canvas-essay", created: false });

    const [strings, ...values] = sqlMock.mock.calls[0];
    expect((strings as TemplateStringsArray).join(" ")).toContain("canvas_import_id IS NOT DISTINCT FROM");
    expect(values).toContain("import-1");
    expect(values).not.toContain(SOURCE);
  });

  it("links a new companion to its source file when it is created", async () => {
    sqlMock.mockResolvedValue([]);
    const tx = vi.fn(async (strings: TemplateStringsArray) =>
      strings.join(" ").includes("FOR KEY SHARE") ? [{ note_id: FOLDER }] : [],
    );
    sqlMock.begin.mockImplementation(async (work: (client: typeof tx) => Promise<unknown>) => work(tx));

    await expect(
      findOrCreateNote(USER, "essay.md", FOLDER, { extractedFromNoteId: SOURCE }),
    ).resolves.toMatchObject({ created: true });

    // a retry after a crash finds the companion by this link, so it must be
    // written with the row rather than by a later update
    const insert = tx.mock.calls.find(([strings]) =>
      strings.join(" ").includes("INSERT INTO app.notes"),
    );
    expect(insert?.[0].join(" ")).toContain("extracted_from_note_id");
    expect(insert?.slice(1)).toContain(SOURCE);
  });
});
