const EXT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ppt: "application/vnd.ms-powerpoint",
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
};

export const PROCESSABLE_TYPES = new Set([...Object.values(EXT_MIME), "text/x-markdown"]);

// Canvas reports whatever the uploader's browser claimed, including text/html
// and image/svg+xml. Never pass that through: a stored object keeps the type
// it was written with, and an active type served from the app origin is XSS
export function resolveMimeType(
  filename?: string | null,
  canvasMimeType?: string | null,
): string {
  if (canvasMimeType && PROCESSABLE_TYPES.has(canvasMimeType))
    return canvasMimeType;
  const ext = filename?.toLowerCase().split(".").pop();
  if (ext && EXT_MIME[ext]) return EXT_MIME[ext];
  return "application/octet-stream";
}
