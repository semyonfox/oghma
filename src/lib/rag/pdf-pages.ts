// finds which PDF page a stored passage came from. pages are kept as the number
// of visible characters before each one, because every later step (cleaning,
// chunking, joining sentences) changes only the whitespace

const WHITESPACE = /\s+/g;

/** entry N is where page N + 1 starts, counted in non-whitespace characters */
export function pdfPageStarts(pages: readonly { text: string }[]): number[] {
  let visible = 0;
  return pages.map(({ text }) => {
    const start = visible;
    visible += text.replace(WHITESPACE, "").length;
    return start;
  });
}

/**
 * Puts a `[page N]` marker before the text of each page in a passage. Returns
 * the passage unchanged when it is no longer in the document as extracted.
 */
export function markPdfPages(
  passage: string,
  document: string,
  pageStarts: readonly number[],
): string {
  const offset = document
    .replace(WHITESPACE, "")
    .indexOf(passage.replace(WHITESPACE, ""));
  if (offset < 0 || pageStarts.length === 0) return passage;

  const first = pageStarts.findLastIndex((start) => start <= offset);
  let next = first + 1;
  let visible = offset;
  let marked = `[page ${first + 1}] `;
  for (const character of passage.split("")) {
    if (character.trim()) {
      if (visible === pageStarts[next]) {
        // blank pages start where the next one does
        while (pageStarts[next + 1] === visible) next += 1;
        marked += `\n[page ${next + 1}] `;
        next += 1;
      }
      visible += 1;
    }
    marked += character;
  }
  return marked;
}
