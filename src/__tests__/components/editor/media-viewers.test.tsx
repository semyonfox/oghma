// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ImageViewer from "@/components/editor/image-viewer";
import VideoViewer from "@/components/editor/video-viewer";
import type { FileSpec } from "@/lib/notes/state/layout";

const mocks = vi.hoisted(() => ({
  useSignedUrl: vi.fn(),
}));

vi.mock("@/components/editor/use-signed-url", () => ({
  useSignedUrl: (...args: unknown[]) => mocks.useSignedUrl(...args),
}));

vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({ t: (key: string) => key }),
}));

const image: FileSpec = {
  fileId: "img-1",
  fileType: "image",
  title: "Slide 1",
  sourcePath: "slides/a.png",
};

const video: FileSpec = {
  fileId: "vid-1",
  fileType: "video",
  title: "Lecture recording",
  sourcePath: "videos/a.mp4",
};

describe("media viewers", () => {
  beforeEach(() => {
    mocks.useSignedUrl.mockReset();
  });

  it("pans a zoomed image from the keyboard", () => {
    mocks.useSignedUrl.mockReturnValue({ url: "https://example.test/slide.png", loading: false, error: null });
    render(<ImageViewer file={image} />);

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    const frame = screen.getByRole("group", { name: "Slide 1" });
    fireEvent.keyDown(frame, { key: "ArrowRight" });

    const transform = screen.getByRole("img", { name: "Slide 1" }).parentElement?.style.transform ?? "";
    expect(transform).toContain("translate(48px");
    expect(transform).toContain("scale(1.2)");
    expect(screen.getByText("Move the image with the arrow keys.")).toBeTruthy();
  });

  it("does not leave a failed video as an empty black player", () => {
    mocks.useSignedUrl.mockReturnValue({ url: "", loading: false, error: "network" });
    const { rerender } = render(<VideoViewer file={video} />);

    expect(document.querySelector("video")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("attachment_viewer.unavailable");

    mocks.useSignedUrl.mockReturnValue({ url: "https://example.test/lecture.mp4", loading: false, error: null });
    rerender(<VideoViewer file={video} />);
    fireEvent.error(screen.getByLabelText("Lecture recording"));

    expect(document.querySelector("video")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
