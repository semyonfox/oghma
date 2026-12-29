import logger from "@/lib/logger";
import type { PDFParse } from "pdf-parse";

import { processExtractedText } from "@/lib/canvas/text-processing";
import { chunkText } from "@/lib/rag/chunking";
import { pdfPageStarts } from "@/lib/rag/pdf-pages";
import { decodeTextFile, sanitizePostgresText } from "@/lib/text-sanitize";
import { markerOcrEnabled } from "@/lib/marker/config";
import { extractWithMarker } from "@/lib/marker/ocr";
import type { MarkerImages } from "@/lib/marker/output";

type ExtractionSource = "text" | "marker" | "pdf-parse" | "skipped";

export interface ExtractionResult {
  rawText: string;
  chunks: string[];
  source: ExtractionSource;
  markerImages?: MarkerImages;
  markerMetadata?: unknown;
  // page range marker was asked to extract; null/absent means full document
  pageRange?: string | null;
  // set for a PDF read from its text layer, so an answer can cite the page
  pageStarts?: number[];
}

interface ExtractContentParams {
  buffer: Buffer;
  filename: string;
  mimeType?: string;
}

function isTextLikeFile(filename: string, mimeType?: string): boolean {
  if (mimeType?.startsWith("text/")) return true;
  const ext = filename.toLowerCase().split(".").pop();
  return Boolean(ext && ["md", "markdown", "txt"].includes(ext));
}

async function extractPdfTextLayer(
  buffer: Buffer,
): Promise<{ rawText: string; chunks: string[]; pageStarts: number[] } | null> {
  let parser: PDFParse | null = null;
  try {
    const pdfParse = await import("pdf-parse");
    parser = new pdfParse.PDFParse({ data: buffer });
    // pdf-parse adds a synthetic footer to every page by default
    const result = await parser.getText({ pageJoiner: "" });
    const rawText = processExtractedText(result.text);
    if (!rawText) return null;
    return {
      rawText,
      chunks: chunkText(rawText),
      pageStarts: pdfPageStarts(
        result.pages.map((page) => ({ text: sanitizePostgresText(page.text) })),
      ),
    };
  } catch (error) {
    // the converter gets the file next, so this is only worth a warning
    logger.warn("pdf text layer unreadable", { error });
    return null;
  } finally {
    // the long-lived worker parses every imported PDF; without this each
    // pdf.js document stays loaded
    await parser?.destroy().catch(() => {});
  }
}

export async function extractContentFromBuffer({
  buffer,
  filename,
  mimeType,
}: ExtractContentParams): Promise<ExtractionResult> {
  if (isTextLikeFile(filename, mimeType)) {
    const rawText = decodeTextFile(buffer);
    return { rawText, chunks: chunkText(rawText), source: "text" };
  }

  // Use the PDF text layer first. This is CPU-only and lets searchable PDFs
  // become RAG-ready without waiting for the optional OCR service.
  if (mimeType === "application/pdf") {
    const textLayer = await extractPdfTextLayer(buffer);
    if (textLayer) {
      return {
        rawText: textLayer.rawText,
        chunks: textLayer.chunks,
        source: "pdf-parse",
        pageStarts: textLayer.pageStarts,
      };
    }
  }

  // the direct Marker server is an explicit fallback for scanned/image-only
  // documents. serverless Marker is queued by the caller on a skipped result
  if (process.env.MARKER_API_URL && markerOcrEnabled()) {
    const marker = await extractWithMarker(buffer, filename);
    return {
      rawText: marker.text,
      chunks: marker.chunks,
      source: "marker",
      markerImages: marker.images ?? {},
      markerMetadata: marker.metadata ?? null,
      pageRange: marker.pageRange,
    };
  }
  return { rawText: "", chunks: [], source: "skipped" };
}
