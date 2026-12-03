import { describe, expect, it } from "vitest";
import { processExtractedText } from "@/lib/canvas/text-processing";

describe("processExtractedText", () => {
  it("keeps document structure, non-Latin text, numbers and maths from the PDF text layer", () => {
    const raw = "  Notes\r\n\r\nA. Ω = 2\r\nB. 你好\r\n \t\r\n\fCode\r\n    x = 1\r\n";
    expect(processExtractedText(raw)).toBe("Notes\n\nA. Ω = 2\nB. 你好\n\nCode\n    x = 1");
  });
});
