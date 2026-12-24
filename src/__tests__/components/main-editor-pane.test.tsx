// @vitest-environment jsdom

import React from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ isDesktop: true }));

vi.mock("@/lib/hooks/use-media-query", () => ({ default: () => mocks.isDesktop }));
vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/editor/editor-pane", () => ({
  default: ({ pane, splitInteractionsEnabled }: { pane: "A" | "B"; splitInteractionsEnabled?: boolean }) => (
    <div data-testid={`pane-${pane}`} data-split-interactions={String(splitInteractionsEnabled)} />
  ),
}));

import MainEditorPane from "@/components/editor/main-editor-pane";
import useLayoutStore from "@/lib/notes/state/layout";

beforeEach(() => {
  mocks.isDesktop = true;
  useLayoutStore.getState().resetWorkspace();
});

it("makes the old editor inert, without remounting it, while the route loads", () => {
  const { rerender } = render(<MainEditorPane />);
  const primary = screen.getByTestId("pane-A");

  rerender(<MainEditorPane primaryLoading />);
  expect(screen.getByRole("status").textContent).toBe("Loading...");
  expect(primary.closest("[inert]")).toBeTruthy();

  rerender(<MainEditorPane />);
  expect(screen.getByTestId("pane-A")).toBe(primary);
  expect(primary.closest("[inert]")).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
});

it("returns keyboard shortcuts to the main note on phones and keeps the side tabs", () => {
  mocks.isDesktop = false;
  useLayoutStore.getState().placeFileInPane({ fileId: "b", fileType: "note" }, "B");

  render(<MainEditorPane />);

  expect(screen.getByTestId("pane-A").dataset.splitInteractions).toBe("false");
  expect(useLayoutStore.getState().activePane).toBe("A");
  expect(useLayoutStore.getState().paneB?.fileId).toBe("b");
});
