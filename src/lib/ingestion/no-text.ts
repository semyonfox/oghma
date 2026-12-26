import logger from "@/lib/logger";
import { stripMarkdown } from "@/lib/rag/strip-markdown";

const FILE_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
};

/** pictures alone are not text: a scan can come back from the converter as nothing but image links */
function hasText(markdown: string): boolean {
  return /[\p{L}\p{N}]/u.test(stripMarkdown(markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, "")));
}

/**
 * Such a file imports as done with nothing to search or read, so say it here.
 * Returns the reason, for the ingestion row, or undefined when there is text.
 */
export function reportNoText({ text, source, mimeType, noteId, jobId }: {
  text: string;
  source: string;
  mimeType: string;
  noteId: string;
  jobId?: string | null;
}): string | undefined {
  if (hasText(text)) return undefined;
  const stage = source === "skipped" ? "no converter available" : "extraction returned no text";
  logger.warn("file has no text", { stage, source, fileType: FILE_TYPES[mimeType] ?? "other", noteId, jobId });
  return `No text: ${stage}`;
}
