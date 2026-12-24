// @vitest-environment jsdom
import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({ t: (key: string) => key }),
}));
vi.mock("@/lib/hooks/use-media-query", () => ({ default: () => true }));
import EditorPane from "@/components/editor/editor-pane";
import useLayoutStore from "@/lib/notes/state/layout";
import useSaveIndicatorStore from "@/lib/notes/state/save-indicator";
const a = { fileId: "note-a", fileType: "note" as const, title: "Lecture A" };
const b = { fileId: "note-b", fileType: "note" as const, title: "Lecture B" };
afterEach(cleanup);
beforeEach(() =>
  useLayoutStore.setState({
    paneA: a,
    paneB: b,
    sideFiles: [b],
    activePane: "A",
    rightPanelOpen: true,
    rightPanelTab: "file",
  }),
);
describe("editor pane context", () => {
  it("returns context and focus to the main note after closing the side file", async () => {
    render(<><EditorPane pane="A" file={a} /><EditorPane pane="B" file={b} /></>);
    fireEvent.click(screen.getByRole("button", { name: "Close this pane" }));
    expect(useLayoutStore.getState().activePane).toBe("A");
    expect(useLayoutStore.getState().sideFiles).toEqual([]);
    await waitFor(() => expect(document.activeElement?.getAttribute("data-editor-pane")).toBe("A"));
  });
  it("swaps a side file with the main note and moves the URL with it", () => {
    render(<EditorPane pane="B" file={b} />);
    fireEvent.click(screen.getByRole("button", { name: "Swap with the main note" }));
    expect(useLayoutStore.getState().paneA.fileId).toBe(b.fileId);
    expect(useLayoutStore.getState().sideFiles.map((file) => file.fileId)).toEqual([a.fileId]);
    expect(push).toHaveBeenCalledWith(`/notes/${b.fileId}`);
  });
  it("keeps the save announcement mounted and exposes an actionable retry", () => {
    const save = vi.fn();
    useSaveIndicatorStore.setState({
      files: { [a.fileId]: { state: "dirty", save } },
    });
    render(<EditorPane pane="A" file={a} />);
    // the pane also renders a study-label status, so pick the save announcement by its text
    const status = screen.getByText("Unsaved", { selector: '[role="status"]' });
    act(() =>
      useSaveIndicatorStore
        .getState()
        .setIndicator(a.fileId, { state: "saving", save }),
    );
    expect(status.textContent).toBe("Saving...");
    act(() =>
      useSaveIndicatorStore
        .getState()
        .setIndicator(a.fileId, { state: "saved", save }),
    );
    expect(screen.getByText("Saved", { selector: '[role="status"]' })).toBe(
      status,
    );
    expect(status.textContent).toBe("Saved");
    act(() =>
      useSaveIndicatorStore
        .getState()
        .setIndicator(a.fileId, { state: "error", save }),
    );
    expect(status.textContent).toBe("Save failed");
    const retry = screen.getAllByRole("button", { name: "Retry save" })[0];
    retry.focus();
    save.mockImplementation(() =>
      useSaveIndicatorStore
        .getState()
        .setIndicator(a.fileId, { state: "saving", save }),
    );
    fireEvent.click(retry);
    expect(save).toHaveBeenCalledOnce();
    expect(document.activeElement?.getAttribute("data-editor-pane")).toBe("A");
    expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
  });
});
