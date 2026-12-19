import { fromHtml } from "hast-util-from-html";
import type { RootContent } from "hast";
import { marked } from "marked";

// Accept any RFC 4122 version so links to pre-v7 notes remain usable.
const UUID_PATTERN =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";

const INTERNAL_NOTE_LINK = new RegExp(
  `^/notes/(${UUID_PATTERN})(?:[?#].*)?$`,
  "i",
);

const HREF_TAGS = new Set(["a", "area", "link"]);
const SRC_TAGS = new Set([
  "audio", "embed", "iframe", "input", "img", "javascript", "source", "track", "video",
]);

export function buildInternalNoteHref(noteId: string): string {
  return `/notes/${noteId}`;
}

export function parseInternalNoteHref(href: string | undefined | null) {
  if (!href) return null;
  const match = INTERNAL_NOTE_LINK.exec(href.trim());
  return match?.[1]?.toLowerCase() ?? null;
}

export function extractInternalNoteIds(content: string): string[] {
  const tree = fromHtml(marked(content, { async: false }), { fragment: true });
  const ids = new Set<string>();

  function collect(nodes: RootContent[]) {
    for (const node of nodes) {
      if (node.type !== "element") continue;
      const property = HREF_TAGS.has(node.tagName)
        ? "href"
        : SRC_TAGS.has(node.tagName)
          ? "src"
          : null;
      const href = property ? node.properties[property] : undefined;
      const id = parseInternalNoteHref(typeof href === "string" ? href : undefined);
      if (id) ids.add(id);
      collect(node.children);
    }
  }

  collect(tree.children);
  return [...ids];
}
