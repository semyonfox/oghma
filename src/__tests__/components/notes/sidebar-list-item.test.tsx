// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import SidebarListItem from "@/components/notes/sidebar/sidebar-list-item";
import { NOTE_DELETED, NOTE_PINNED, NOTE_SHARED } from "@/lib/notes/types/meta";
import type { NoteModel } from "@/lib/notes/types/note";

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.ComponentProps<"a"> & { href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/notes",
}));

vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({ t: (key: string) => key }),
}));

vi.mock("@/lib/notes/state/tree", () => ({
  default: (selector: (state: { initLoaded: boolean }) => unknown) => selector({ initLoaded: true }),
}));

vi.mock("@/lib/notes/state/layout", () => ({
  default: (selector: (state: { setPaneA: () => void; setActivePane: () => void }) => unknown) =>
    selector({ setPaneA: vi.fn(), setActivePane: vi.fn() }),
}));

vi.mock("@/lib/notes/state/sync-status", () => ({
  default: (selector: (state: { status: Record<string, string> }) => unknown) =>
    selector({ status: { "note-1": "modified" } }),
}));

function note(overrides: Partial<NoteModel>): NoteModel {
  return {
    id: "note-1",
    title: "Lecture",
    deleted: NOTE_DELETED.NORMAL,
    shared: NOTE_SHARED.PRIVATE,
    pinned: NOTE_PINNED.PINNED,
    ...overrides,
  };
}

describe("SidebarListItem", () => {
  it("opens a file from its row instead of a nested button", () => {
    render(
      <SidebarListItem
        item={note({ title: "Lecture" })}
        onToggle={vi.fn()}
        isExpanded={false}
        hasChildren={false}
      />,
    );

    const link = screen.getByRole("link", { name: "Lecture, Modified" });
    expect(link.getAttribute("href")).toBe("/notes/note-1");
    expect(within(link).queryByRole("button")).toBeNull();
  });

  it("keeps the folder expand control outside the link", () => {
    render(
      <SidebarListItem
        item={note({ id: "folder-1", title: "Databases", isFolder: true })}
        onToggle={vi.fn()}
        isExpanded={false}
        hasChildren
      />,
    );

    const expand = screen.getByRole("button", { name: "Expand" });
    const link = screen.getByRole("link", { name: "Databases" });
    expect(link.contains(expand)).toBe(false);
  });
});
