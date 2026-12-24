import { describe, expect, it } from "vitest";
import {
  DEFAULT_EDITOR_SIZE,
  getEditorMaxWidth,
  normalizeEditorSize,
} from "@/lib/notes/editor-width";

describe("editor width settings", () => {
  it("keeps every supported width value", () => {
    expect(normalizeEditorSize("large")).toBe("large");
    expect(normalizeEditorSize("full")).toBe("full");
  });

  it("falls back to the default for unknown or retired values", () => {
    expect(DEFAULT_EDITOR_SIZE).toBe("large");
    expect(normalizeEditorSize(undefined)).toBe("large");
    expect(normalizeEditorSize("wide")).toBe("large");
    expect(normalizeEditorSize("small")).toBe("large");
    expect(normalizeEditorSize("medium")).toBe("large");
  });

  it("uses the large width by default", () => {
    expect(getEditorMaxWidth(undefined)).toBe("62rem");
  });

  it("removes the max width for full", () => {
    expect(getEditorMaxWidth("full")).toBe("none");
  });
});
