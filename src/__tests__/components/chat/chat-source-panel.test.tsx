// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChatSourcePanel from "@/components/chat/chat-source-panel";

vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({ t: (key: string) => key }),
}));

vi.mock("@/lib/markdown/renderer", () => ({
  default: ({ children }: { children: string }) => <div>{children}</div>,
}));

const sources = [{ id: "note-1", title: "Lecture" }];

describe("ChatSourcePanel", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  it("shows a failed citation load instead of an empty preview", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
    render(<ChatSourcePanel sources={sources} />);

    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't load this source.");
    expect(screen.queryByText("No preview available for this source.")).toBeNull();

    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      title: "Lecture",
      content: "Cited paragraph",
      mimeType: "text/markdown",
    }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Cited paragraph")).toBeTruthy();
  });

  it("keeps an empty note distinct from a failed load", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      title: "Lecture",
      content: "  ",
      mimeType: "text/markdown",
    }));
    render(<ChatSourcePanel sources={sources} />);

    expect(await screen.findByText("No preview available for this source.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
