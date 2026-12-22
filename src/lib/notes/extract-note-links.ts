import { fromHtml } from "hast-util-from-html";
import type { RootContent } from "hast";
import { marked } from "marked";
import { parseInternalNoteHref } from "@/lib/notes/internal-links";

// kept apart from internal-links so the editor and renderer bundles skip marked and the html parser
const HREF_TAGS = new Set(["a", "area", "link"]);
const SRC_TAGS = new Set([
  "audio", "embed", "iframe", "input", "img", "javascript", "source", "track", "video",
]);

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
