export type ImportProblem = "unreadable" | "too_large" | "no_text";

/** Turns the reason saved with an import into one the person can act on. */
export function importProblem(saved: unknown): ImportProblem | null {
  if (typeof saved !== "string") return null;
  if (/_BYTES\b/.test(saved)) return "too_large";
  // pdfium's wording for a damaged file, a web page saved as .pdf, or a locked one
  if (/failed to load document|\bpdfium\b/i.test(saved)) return "unreadable";
  return saved.startsWith("No text:") ? "no_text" : null;
}
