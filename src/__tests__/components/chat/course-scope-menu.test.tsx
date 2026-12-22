// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CourseScopeMenu from "@/components/chat/course-scope-menu";

const mocks = vi.hoisted(() => ({
  fetchChildren: vi.fn(),
  push: vi.fn(),
  // the real t is stable across renders, and the menu's effect depends on it
  i18n: { t: (key: string) => key },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock("@/lib/notes/api/tree", () => ({
  treeAPI: { fetchChildren: mocks.fetchChildren },
}));

vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => mocks.i18n,
}));

describe("CourseScopeMenu", () => {
  beforeEach(() => {
    mocks.fetchChildren.mockReset();
    mocks.push.mockReset();
  });

  it("shows a module-list failure instead of an empty course menu", async () => {
    mocks.fetchChildren.mockRejectedValueOnce(new Error("offline"));
    render(<CourseScopeMenu />);

    expect((await screen.findByRole("alert")).textContent).toContain("Failed to load folder contents");

    mocks.fetchChildren.mockResolvedValueOnce({ items: [] });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
