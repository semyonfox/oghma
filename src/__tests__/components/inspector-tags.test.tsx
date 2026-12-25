// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ mutateNote: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/study-map/note-study-labels", () => ({ default: () => null }));
vi.mock("@/lib/notes/state/note", () => ({
  default: { getState: () => ({ mutateNote: mocks.mutateNote }) },
}));

import NoteInspectorPanel from "@/components/notes/note-inspector-panel";
import useLayoutStore from "@/lib/notes/state/layout";
import useSaveIndicatorStore from "@/lib/notes/state/save-indicator";

const NOTE_ID = "0198f4ec-4f16-7000-8000-000000000001";

function openInspector() {
  useLayoutStore.setState({
    paneA: { fileId: NOTE_ID, fileType: "note", title: "Lecture" },
    paneB: null,
    activePane: "A",
    rightPanelOpen: true,
    rightPanelTab: "meta",
    openTools: ["meta"],
  });
  render(<NoteInspectorPanel />);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mutateNote.mockResolvedValue(undefined);
  useSaveIndicatorStore.setState({ files: {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    Response.json(url.endsWith("/backlinks")
      ? { incoming: [], outgoing: [] }
      : { id: NOTE_ID, title: "Lecture", content: "# Body", updatedAt: "2026-12-01T10:00:00.000Z" }),
  ));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("inspector tags", () => {
  it("saves through the note store fenced on the version it read", async () => {
    openInspector();

    const input = await screen.findByRole("textbox", { name: "add tag" });
    await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(input, { target: { value: "exam" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      // the server refuses the write if the note changed on another device since
      expect(mocks.mutateNote).toHaveBeenCalledWith(NOTE_ID, {
        content: "---\ntags:\n  - exam\n---\n\n# Body",
        expectedUpdatedAt: "2026-12-01T10:00:00.000Z",
      }),
    );
  });

  it("holds tag edits while an editor has unsaved text for the note", async () => {
    useSaveIndicatorStore.setState({
      files: { [NOTE_ID]: { state: "dirty", ready: true, save: vi.fn() } },
    });
    openInspector();

    // the note itself has loaded; only the unsaved editor blocks the edit
    await screen.findByText(NOTE_ID);
    const input = screen.getByRole("textbox", { name: "add tag" });
    fireEvent.change(input, { target: { value: "exam" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect((input as HTMLInputElement).disabled).toBe(true);
    expect(mocks.mutateNote).not.toHaveBeenCalled();
  });
});

it("shows the note when a save lands during its first load", async () => {
  const note = { id: NOTE_ID, title: "Lecture", content: "# Body", updatedAt: "2026-12-01T10:00:00.000Z" };
  const pending: Array<() => void> = [];
  vi.stubGlobal("fetch", vi.fn((url: string) =>
    url.endsWith("/backlinks")
      ? Promise.resolve(Response.json({ incoming: [], outgoing: [] }))
      : new Promise<Response>((resolve) => { pending.push(() => resolve(Response.json(note))); }),
  ));
  openInspector();
  window.dispatchEvent(new CustomEvent("note-content-sync", {
    detail: { fileId: NOTE_ID, content: "# Saved", updatedAt: "2026-12-01T10:05:00.000Z" },
  }));
  await act(async () => pending.forEach((respond) => respond()));

  await screen.findByText(NOTE_ID);
  expect(screen.queryByText("Loading...")).toBeNull();
});

describe("inspector keyboard recovery", () => {
  it("keeps Tasks in the tab order and supports arrows, Home and End", () => {
    useLayoutStore.setState({
      paneA: { fileId: "", fileType: "note" },
      paneB: null,
      activePane: "A",
      rightPanelOpen: true,
      rightPanelTab: "tasks",
      openTools: ["meta", "tasks"],
    });
    render(<NoteInspectorPanel presentation="drawer" />);
    const tasks = screen.getByRole("tab", { name: "Tasks" });
    const ai = screen.getByRole("tab", { name: "New AI chat" });
    expect(tasks.tabIndex).toBe(0);
    expect(ai.tabIndex).toBe(-1);
    tasks.focus();
    fireEvent.keyDown(tasks, { key: "ArrowRight" });
    expect(document.activeElement).toBe(ai);
    expect(ai.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(ai, { key: "End" });
    expect(document.activeElement).toBe(tasks);
    fireEvent.keyDown(tasks, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(
      screen.getByRole("tab", { name: "Details" }),
    );
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(document.activeElement).toBe(ai);
  });
});
