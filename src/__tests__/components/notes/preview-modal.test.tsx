// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PreviewModal from "@/components/notes/preview-modal";
import usePortalStore from "@/lib/notes/state/portal";

vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({ t: (key: string) => key }),
}));

describe("PreviewModal", () => {
  beforeEach(() => {
    const anchor = document.createElement("a");
    document.body.appendChild(anchor);
    usePortalStore.setState((state) => ({
      preview: { ...state.preview, visible: true, anchor, data: { id: "note-1" } },
    }));
  });

  it("does not present a failed hover preview as an untitled note", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 500 })));
    render(<PreviewModal />);

    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't load this source.");
    expect(screen.queryByText("Untitled")).toBeNull();

    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      title: "Lecture",
      content: "The cited paragraph.",
    }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Lecture" })).toBeTruthy();
  });
});
