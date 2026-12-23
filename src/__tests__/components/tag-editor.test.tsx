// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NoteConflictError } from "@/lib/notes/api/note";

const mocks = vi.hoisted(() => ({ mutateNote: vi.fn() }));

vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({ t: (key: string) => key }),
}));
vi.mock("@/lib/hooks/use-media-query", () => ({ default: () => true }));
vi.mock("@/lib/notes/state/note", () => ({
  default: { getState: () => ({ mutateNote: mocks.mutateNote }) },
}));

import { TagEditor } from "@/components/notes/sidebar/tag-editor";
import useTagEditorStore from "@/lib/notes/state/tag-editor";

const NOTE_ID = "0198f4ec-4f16-7000-8000-000000000001";
let stored: { content: string; updatedAt: string };

beforeEach(() => {
  stored = { content: "---\ntags:\n  - old\n---\n\n# Body", updatedAt: "2026-12-01T10:00:00.000Z" };
  // refuses a stale stamp and accepts a save without one, as PUT /api/notes/[id] does
  mocks.mutateNote.mockReset().mockImplementation(
    async (_id: string, payload: { content: string; expectedUpdatedAt?: string }) => {
      if (payload.expectedUpdatedAt && payload.expectedUpdatedAt !== stored.updatedAt) {
        throw new NoteConflictError(stored.updatedAt);
      }
      stored = { content: payload.content, updatedAt: `${stored.updatedAt.slice(0, 17)}30.000Z` };
      return { id: NOTE_ID, title: "Lecture", ...stored };
    },
  );
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    Response.json(
      url.startsWith("/api/study-maps") ? []
        : url === "/api/tree/tags/names" ? { tags: [] }
          : { id: NOTE_ID, title: "Lecture", ...stored },
    ),
  ));
  useTagEditorStore.getState().open(
    [{ id: NOTE_ID, title: "Lecture", materialId: NOTE_ID, noteId: NOTE_ID, courseId: null }],
    null,
  );
});

afterEach(() => {
  cleanup();
  useTagEditorStore.getState().close();
  vi.unstubAllGlobals();
});

it("keeps text saved elsewhere while the panel was open", async () => {
  render(<TagEditor />);
  await screen.findByText("#old");
  stored = { content: "---\ntags:\n  - old\n---\n\n# Body\n\nwritten on my phone", updatedAt: "2026-12-01T11:00:00.000Z" };

  const input = screen.getByRole("textbox", { name: "Add a #tag" });
  fireEvent.change(input, { target: { value: "exam" } });
  fireEvent.keyDown(input, { key: "Enter" });

  await screen.findByText("#exam");
  expect(stored.content).toContain("written on my phone");
  expect(stored.content).toContain("- exam");

  // the next edit starts from the version the retry saved
  fireEvent.click(screen.getByRole("checkbox", { name: "#old" }));
  await waitFor(() => expect(stored.content).not.toContain("- old"));
  expect(stored.content).toContain("written on my phone");
  expect(mocks.mutateNote).toHaveBeenCalledTimes(3);
});
