import { beforeEach, describe, expect, it, vi } from "vitest";

const { sqlMock } = vi.hoisted(() => ({ sqlMock: vi.fn() }));

vi.mock("@/database/pgsql", () => ({ default: sqlMock }));
vi.mock("@/lib/chat/session", () => ({
  resolveSession: vi.fn(async () => "session-1"),
  setSessionScope: vi.fn(async () => ({ scope: { notes: [], folders: [] } })),
  loadSessionContext: vi.fn(),
  loadHistory: vi.fn(async () => []),
  persistMessage: vi.fn(),
}));

import { normalizeScope } from "@/lib/chat/normalize-scope";

const PDF = "11111111-1111-4111-8111-111111111111";
const COMPANION = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";

describe("normalizeScope", () => {
  beforeEach(() => {
    sqlMock.mockReset();
  });

  it("includes the Markdown companion when chat is scoped to the PDF", async () => {
    sqlMock.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(" ");
      if (!text.includes("extracted_from_note_id")) return [];
      expect(values).toContain(USER);
      expect(values).toContainEqual([PDF]);
      return [{ note_id: COMPANION }];
    });

    const scope = await normalizeScope(
      USER,
      { noteIds: [PDF] },
      { noteIds: [PDF] },
      undefined,
      "what does this say?",
      [],
      { persistUserMessage: false },
    );

    expect(scope.scopedNoteIds).toEqual([PDF, COMPANION]);
  });
});
