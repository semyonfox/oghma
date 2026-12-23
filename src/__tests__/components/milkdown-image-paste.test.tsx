// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/notes/hooks/use-i18n", () => ({ default: () => ({ t: (key: string) => key }) }));
vi.mock("@/lib/markdown/components/mermaid-viewer-dialog", () => ({ default: () => null }));
vi.mock("@/lib/markdown/components/mermaid-inline-viewer", () => ({ default: () => null }));

import MilkdownWriteEditor from "@/components/editor/milkdown-write-editor";

const NOTE_ID = "0198f4ec-4f16-7000-8000-000000000001";

class FakeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// jsdom has neither event class and the upload plugin checks for both
class FakeClipboardEvent extends Event {
  clipboardData: unknown = null;
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeObserver);
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  vi.stubGlobal("ClipboardEvent", FakeClipboardEvent);
  vi.stubGlobal("DragEvent", class extends Event {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function pasteImage(response: () => Response) {
  const upload = vi.fn(async (_url: string) => response());
  vi.stubGlobal("fetch", upload);
  const onChange = vi.fn();
  const { container } = render(
    <MilkdownWriteEditor value="Body" onChange={onChange} currentNoteId={NOTE_ID} />,
  );
  const document = await waitFor(() => {
    const element = container.querySelector(".ProseMirror");
    if (!element) throw new Error("editor not mounted");
    return element;
  });
  const file = new File(["bytes"], "photo.heic", { type: "image/heic" });
  const event = new FakeClipboardEvent("paste", { bubbles: true, cancelable: true });
  event.clipboardData = { files: Object.assign([file], { item: () => file }), items: [], types: ["Files"], getData: () => "" };
  await act(async () => { document.dispatchEvent(event); });
  await waitFor(() => expect(upload).toHaveBeenCalledWith("/api/upload", expect.anything()));
  await waitFor(() => expect(container.textContent).not.toContain("Upload in progress"));
  fireEvent.blur(document);
  return { container, saved: onChange.mock.lastCall?.[0] ?? "Body" };
}

it("adds nothing to the note when a pasted image cannot be uploaded", async () => {
  const { container, saved } = await pasteImage(() => Response.json({ error: "unsupported" }, { status: 415 }));

  expect(saved.trim()).toBe("Body");
  expect(container.querySelector(".milkdown-image-block")).toBeNull();
});

it("adds an uploaded image by its stored URL", async () => {
  const { saved } = await pasteImage(() =>
    Response.json({ noteId: NOTE_ID, url: "/api/upload?path=notes%2Fphoto.png&stream=1" }));

  expect(saved).toContain("/api/upload?path=notes%2Fphoto.png");
});
