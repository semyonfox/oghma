import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const extractWithMarker = vi.hoisted(() => vi.fn());
const getPdfText = vi.hoisted(() => vi.fn());
const destroyPdf = vi.hoisted(() => vi.fn());

vi.mock("@/lib/marker/ocr", () => ({ extractWithMarker }));
vi.mock("pdf-parse", () => ({
  PDFParse: class {
    getText = getPdfText;
    destroy = destroyPdf;
  },
}));

import { extractContentFromBuffer } from "@/lib/ingestion/extraction-core";

describe("Marker OCR environment toggle", () => {
  beforeEach(() => {
    process.env.MARKER_API_URL = "http://marker.test";
    delete process.env.MARKER_OCR_ENABLED;
    extractWithMarker.mockResolvedValue({
      text: "OCR text",
      chunks: ["OCR text"],
      images: {},
      metadata: null,
      pageRange: null,
    });
    getPdfText.mockResolvedValue({ text: "CPU text layer", pages: [{ num: 1, text: "CPU text layer" }] });
    destroyPdf.mockResolvedValue(undefined);
  });

  afterEach(() => {
    delete process.env.MARKER_API_URL;
    delete process.env.MARKER_OCR_ENABLED;
    vi.clearAllMocks();
  });

  it("bypasses configured Marker OCR by default", async () => {
    const result = await extractContentFromBuffer({
      buffer: Buffer.from("document"),
      filename: "lecture.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });

    expect(extractWithMarker).not.toHaveBeenCalled();
    expect(result.source).toBe("skipped");
  });

  // same truthy set the worker startup validation and serverless gate accept
  it.each(["true", "1", "on", "yes", " TRUE "])(
    "uses Marker OCR only when MARKER_OCR_ENABLED=%s",
    async (value) => {
      process.env.MARKER_OCR_ENABLED = value;

      const result = await extractContentFromBuffer({
        buffer: Buffer.from("document"),
        filename: "lecture.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      });

      expect(result.source).toBe("marker");
    },
  );

  it("uses CPU PDF parsing before Marker even when Marker is enabled", async () => {
    process.env.MARKER_OCR_ENABLED = "true";

    const result = await extractContentFromBuffer({
      buffer: Buffer.from("%PDF-1.7"),
      filename: "lecture",
      mimeType: "application/pdf",
    });

    expect(result.source).toBe("pdf-parse");
    expect(result.rawText).toBe("CPU text layer");
    expect(getPdfText).toHaveBeenCalledWith({ pageJoiner: "" });
    expect(extractWithMarker).not.toHaveBeenCalled();
  });

  it("releases the PDF parser when the text layer cannot be read", async () => {
    getPdfText.mockRejectedValueOnce(new Error("corrupt xref"));

    const result = await extractContentFromBuffer({
      buffer: Buffer.from("%PDF-1.7"),
      filename: "scan.pdf",
      mimeType: "application/pdf",
    });

    expect(result.source).toBe("skipped");
    expect(destroyPdf).toHaveBeenCalledOnce();
  });

  it.each(["false", "0", "off", " FALSE ", "unexpected"])(
    "bypasses Marker OCR when MARKER_OCR_ENABLED=%s",
    async (value) => {
      process.env.MARKER_OCR_ENABLED = value;

      const result = await extractContentFromBuffer({
        buffer: Buffer.from("document"),
        filename: "lecture.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      });

      expect(extractWithMarker).not.toHaveBeenCalled();
      expect(result.source).toBe("skipped");
    },
  );
});

describe("text file extraction", () => {
  it("keeps the words of a Windows-1252 file instead of replacement characters", async () => {
    // "Résumé: café €5" saved by an older Windows editor
    const cp1252 = Buffer.from([
      0x52, 0xe9, 0x73, 0x75, 0x6d, 0xe9, 0x3a, 0x20, 0x63, 0x61, 0x66, 0xe9, 0x20, 0x80, 0x35,
    ]);

    const extracted = await extractContentFromBuffer({
      buffer: cp1252,
      filename: "resume.txt",
      mimeType: "text/plain",
    });

    expect(extracted.rawText).toBe("Résumé: café €5");
    expect(extracted.chunks.join(" ")).toContain("café");
  });

  it("reads UTF-8 as UTF-8", async () => {
    const extracted = await extractContentFromBuffer({
      buffer: Buffer.from("Résumé: café €5"),
      filename: "resume.txt",
      mimeType: "text/plain",
    });

    expect(extracted.rawText).toBe("Résumé: café €5");
  });
});
