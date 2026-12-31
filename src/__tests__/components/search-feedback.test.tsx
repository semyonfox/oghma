// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/notes",
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({ t: (key: string) => key }),
}));
import GlobalSearchModal from "@/components/search/global-search-modal";
import useGlobalSearchStore from "@/lib/global-search/state";
const response = (title: string) =>
  new Response(
    JSON.stringify({
      results: {
        notes: [
          {
            id: title,
            type: "note",
            title,
            href: `/notes/${title}`,
            source: "keyword",
          },
        ],
        chats: [],
        quizzes: [],
      },
    }),
  );
beforeEach(() => {
  vi.clearAllMocks();
  useGlobalSearchStore.setState({ visible: true });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe("search recovery", () => {
  it("hides old results immediately while a new query is pending", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(response("Old lecture"))
        .mockReturnValue(new Promise(() => {})),
    );
    render(<GlobalSearchModal />);
    await screen.findByRole("option", { name: /Old lecture/ });
    const input = screen.getByRole("combobox", { name: "Search OghmaNotes" });
    fireEvent.change(input, { target: { value: "unrelated-query" } });
    expect(screen.queryByRole("option", { name: /Old lecture/ })).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mocks.push).not.toHaveBeenCalled();
  });
  it("shows keyword results first and keeps the highlight when results by meaning arrive above it", async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn((url: string) =>
      url.endsWith("mode=keyword") || url.endsWith("q=")
        ? Promise.resolve(response("Binned lecture"))
        : new Promise((resolve) => { finish = resolve; })));
    render(<GlobalSearchModal />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "binned" } });
    const note = await screen.findByRole("option", { name: /Binned lecture/ });
    expect(note.getAttribute("aria-selected")).toBe("true");
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    const body = await response("Binned lecture").json();
    await act(async () => finish(Response.json({ ...body, destinations: [{ id: "trash", match: true }] })));

    expect(screen.getAllByRole("option").map((row) => row.textContent)[0]).toContain("Trash");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(mocks.push).toHaveBeenCalledWith("/notes/Binned lecture");
  });
  it("offers the closest pages when nothing matches", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      results: { notes: [], chats: [], quizzes: [] },
      destinations: [{ id: "contact", match: false }, { id: "chat", match: false }],
    })));
    render(<GlobalSearchModal />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zzqqxx" } });
    await screen.findByText("No exact match. These pages are the closest.", {}, { timeout: 3000 });
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });
  it("warns when note search is incomplete and keeps the keyword matches", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const body = await response("Tidal currents").json();
      return Response.json({ ...body, semanticSearchIncomplete: url.endsWith("q=tidal") });
    }));
    render(<GlobalSearchModal />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "tidal" } });

    expect((await screen.findByRole("alert")).textContent).toContain("by meaning");
    expect(screen.getByRole("option", { name: /Tidal currents/ })).toBeTruthy();
  });
  it("shows an error and retries instead of reporting no matches", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(new Response("failed", { status: 503 }))
      .mockResolvedValueOnce(response("Recovered lecture"));
    vi.stubGlobal("fetch", request);
    render(<GlobalSearchModal />);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "error.something_went_wrong",
    );
    expect(screen.queryByText("No recent results")).toBeNull();
    const retry = screen.getByRole("button", { name: "Try again" });
    retry.focus();
    fireEvent.click(retry);
    expect(document.activeElement).toBe(screen.getByRole("combobox"));
    await screen.findByRole("option", { name: /Recovered lecture/ });
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("connects arrow-key selection to the active accessible result", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response("Lecture")));
    render(<GlobalSearchModal />);
    await screen.findByRole("option", { name: /Lecture/ });
    const input = screen.getByRole("combobox");
    await act(async () => {
      fireEvent.keyDown(input, { key: "ArrowDown" });
    });
    const selected = screen
      .getAllByRole("option")
      .find((row) => row.getAttribute("aria-selected") === "true");
    expect(input.getAttribute("aria-activedescendant")).toBe(selected?.id);
    await waitFor(() =>
      expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled(),
    );
  });
  it("hands the typed query to a new AI chat without sending it", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response("Normalisation")));
    render(<GlobalSearchModal />);
    const input = screen.getByRole("combobox", { name: "Search OghmaNotes" });
    fireEvent.change(input, { target: { value: "  2NF & BCNF " } });
    fireEvent.click(screen.getByRole("button", { name: /Ask AI Chat about/ }));
    expect(mocks.push).toHaveBeenCalledWith("/chat?q=2NF%20%26%20BCNF");
  });
});
