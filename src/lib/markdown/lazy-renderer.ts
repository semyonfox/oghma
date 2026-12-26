type Renderer = typeof import("./renderer").default;

let renderer: Renderer | undefined;

export const loadedMarkdownRenderer = () => renderer;

/** Loads the Markdown and maths code. Never rejects, so callers keep the plain text if it fails. */
export async function loadMarkdownRenderer() {
  try {
    renderer ??= (await import("./renderer")).default;
  } catch {
    // the next message tries again
  }
  return renderer;
}
