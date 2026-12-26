// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  cleanup,
} from "@testing-library/react";
const tree = vi.hoisted(() => ({ refreshTree: vi.fn(async () => undefined), ownerUserId: "user-1", initLoaded: true }));
const invalidation = vi.hoisted(() => ({ publish: vi.fn() }));
vi.mock("@/lib/notes/state/tree", () => ({ default: { getState: () => tree } }));
vi.mock("@/lib/notes/hooks/use-i18n", () => ({ default: () => ({ t: (key: string) => key, activeLocale: "en" }) }));
vi.mock("@/lib/notes/workspace-invalidation", () => ({ publishWorkspaceInvalidation: invalidation.publish }));

import ActionConfirmation from "@/components/chat/action-confirmation";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const proposal = {
  id,
  tool_name: "canvas_send_conversation",
  input: { recipient: other, body: "<script>injected</script>" },
  status: "pending",
};
const change = {
  id,
  tool_name: "organiseFiles",
  input: {},
  status: "pending",
  preview: {
    title: "Move 1 file?",
    confirm: "Move",
    done: "Moved 1 file",
    groups: [{ label: "To Databases", items: [{ text: "Lab 1" }] }],
  },
};
Element.prototype.scrollIntoView = vi.fn();
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe("reviewing canonical tool proposals", () => {
  it("shows the stored arguments as text and submits only the decision", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(proposal))
      .mockResolvedValueOnce(Response.json({ status: "completed" }));
    vi.stubGlobal("fetch", fetch);
    render(<ActionConfirmation actionId={id} />);
    const approve = await screen.findByRole("button", {
      name: "Approve action",
    });
    expect(document.querySelector("pre")?.textContent).toBe(
      JSON.stringify(proposal.input, null, 2),
    );
    expect(document.querySelector("script")).toBeNull();
    fireEvent.click(approve);
    await screen.findByText("Action completed");
    expect(fetch).toHaveBeenLastCalledWith(
      `/api/chat/actions/${id}`,
      expect.objectContaining({
        method: "POST",
        body: '{"decision":"approve"}',
      }),
    );
  });
  it("tells other tabs and this one when files moved, and again when that is undone", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json(change))
      .mockResolvedValueOnce(Response.json({ status: "completed" }))
      .mockResolvedValueOnce(Response.json({ status: "completed", undone: true, left: 0 }));
    vi.stubGlobal("fetch", fetch);
    render(<ActionConfirmation actionId={id} />);
    fireEvent.click(await screen.findByRole("button", { name: "Move" }));
    await screen.findByText("Moved 1 file");
    expect(invalidation.publish).toHaveBeenCalledWith("user-1", "tree");
    expect(tree.refreshTree).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findByText("Undone: Moved 1 file");
    expect(fetch).toHaveBeenLastCalledWith(`/api/chat/actions/${id}`, expect.objectContaining({ body: '{"decision":"undo"}' }));
    expect(tree.refreshTree).toHaveBeenCalledTimes(2);
  });
  it("cannot approve a new id while still displaying the old proposal", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(proposal))
      .mockImplementationOnce(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetch);
    const view = render(<ActionConfirmation actionId={id} />);
    await screen.findByRole("button", { name: "Approve action" });
    view.rerender(<ActionConfirmation actionId={other} />);
    expect(screen.queryByRole("button", { name: "Approve action" })).toBeNull();
    expect(screen.queryByText("canvas_send_conversation")).toBeNull();
  });
  it("refreshes an open calendar only after an approved calendar action completes", async () => {
    const calendarAction = {
      id,
      tool_name: "changeTimetable",
      input: {},
      status: "pending",
      preview: { title: "Add 1 study block?", confirm: "Add to calendar", done: "Added 1 study block", groups: [] },
    };
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(calendarAction))
        .mockResolvedValueOnce(Response.json({ status: "completed" })),
    );
    const changed = vi.fn();
    window.addEventListener("oghma:time-block-changed", changed);
    try {
      render(<ActionConfirmation actionId={id} />);
      const approve = await screen.findByRole("button", { name: "Add to calendar" });
      expect(changed).not.toHaveBeenCalled();
      fireEvent.click(approve);
      await screen.findByText("Added 1 study block");
      expect(changed).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener("oghma:time-block-changed", changed);
    }
  });
});

