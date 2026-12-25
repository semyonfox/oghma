import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { buildInternalNoteHref } from "@/lib/notes/internal-links";
import { parseWikiLink, wikiLinksResponseSchema, type WikiResolution } from "@/lib/notes/wiki-links";
import { resolveStreamUrl } from "./file-url";

// everything here is drawn over the document. the text itself never changes,
// so a note goes back to Obsidian exactly as it was written

const CALLOUT = /^\[!([\w-]+)\]([+-]?)[ \t]*/;
const WIKI_LINK = /(!?)\[\[([^[\]\n\ufffc]+)\]\]/g;
const LEAF = "\ufffc";
const RESOLVE_DELAY_MS = 200;
const HEADING_WAIT_MS = 10_000;

const CALLOUT_KINDS: Record<string, string> = {
  abstract: "abstract", summary: "abstract", tldr: "abstract",
  info: "info", todo: "todo",
  tip: "tip", hint: "tip", important: "tip",
  success: "success", check: "success", done: "success",
  question: "question", help: "question", faq: "question",
  warning: "warning", caution: "warning", attention: "warning",
  failure: "failure", fail: "failure", missing: "failure",
  danger: "danger", error: "danger",
  bug: "bug", example: "example", quote: "quote", cite: "quote",
};

const ICON_PATHS: Record<string, string> = {
  note: "m4 16 1-4 8.5-8.5a1.8 1.8 0 0 1 2.5 0l.5.5a1.8 1.8 0 0 1 0 2.5L8 15l-4 1Z",
  abstract: "M5 3h10v14H5V3Zm3 4h4M8 10h4M8 13h2",
  info: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0 6v4m0-6.5v.1",
  todo: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm-3 7 2 2 4-4",
  tip: "M10 2.5c1 3 4 4 4 8a4 4 0 0 1-8 0c0-1.5.6-2.5 1.5-3.5.3 1 .8 1.5 1.5 1.8-.3-2.3 0-4.3 1-6.3Z",
  success: "m4 10 4 4 8-9",
  question: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm-2 5a2 2 0 1 1 2.8 1.8c-.6.3-.8.6-.8 1.2m0 2.5v.1",
  warning: "M10 3 2.5 16.5h15L10 3Zm0 5v4m0 2.3v.1",
  failure: "m5 5 10 10M15 5 5 15",
  danger: "m11 2-6 9h4.5L9 18l6-9h-4.5L11 2Z",
  bug: "M7 7a3 3 0 0 1 6 0m-6 0h6v5a3 3 0 0 1-6 0V7ZM3.5 6 7 8.5M3 12h4m-3.5 5L7 13.5M16.5 6 13 8.5m4 3.5h-4m3.5 5L13 13.5",
  example: "M4 5h.1M8 5h8M4 10h.1M8 10h8M4 15h.1M8 15h8",
  quote: "M4 6h4v5c0 2-1 3-3 3m7-8h4v5c0 2-1 3-3 3",
};

interface ObsidianLabels {
  missing: string;
  several: string;
}

interface ObsidianViewOptions {
  labels: ObsidianLabels;
  noteId?: string;
  /** a link nobody can follow was pressed, and touch screens show no tooltip */
  onDeadLink: (message: string) => void;
}

interface ViewState {
  decorations: DecorationSet;
  links: ReadonlyMap<string, WikiResolution>;
  /** callouts opened or closed by hand, by position */
  flipped: ReadonlySet<number>;
  focused: boolean;
}

type ViewChange =
  | { type: "links"; links: Record<string, WikiResolution> }
  | { type: "flip"; pos: number }
  | { type: "focus"; focused: boolean };

const viewKey = new PluginKey<ViewState>("oghma-obsidian-view");

function icon(path: string, className: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}

interface Callout {
  kind: string;
  name: string;
  /** null when the callout can't be folded */
  open: boolean | null;
  title: string;
  hasTitle: boolean;
}

function calloutHead(callout: Callout, pos: number) {
  return (view: EditorView) => {
    const foldable = callout.open !== null;
    const head = document.createElement(foldable ? "button" : "span");
    head.className = "oghma-callout-head";
    head.contentEditable = "false";
    if (foldable) head.append(icon("m7 4 6 6-6 6", "oghma-callout-chevron"));
    head.append(icon(ICON_PATHS[callout.kind] ?? ICON_PATHS.note, "oghma-callout-icon"));
    if (!callout.hasTitle) head.append(callout.title);
    if (head instanceof HTMLButtonElement) {
      head.type = "button";
      head.setAttribute("aria-expanded", String(callout.open));
      head.setAttribute("aria-label", callout.title);
      // keeps the caret, and the phone keyboard, where they were
      head.addEventListener("mousedown", (event) => event.preventDefault());
      head.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        flipCallout(view, pos);
      });
    } else if (callout.hasTitle) {
      head.setAttribute("role", "img");
      head.setAttribute("aria-label", callout.name);
    }
    return head;
  };
}

const isOpen = (fold: string, flipped: boolean) => (fold === "-") === flipped;

function flipCallout(view: EditorView, pos: number) {
  const { state } = view;
  const callout = state.doc.nodeAt(pos);
  if (!callout) return;
  const parts = readCallout(callout, pos);
  const current = viewKey.getState(state);
  if (!parts || !current) return;
  const { tr } = state;
  // a caret in the body holds the callout open, so closing moves it out first
  const caretInBody = current.focused &&
    touches(state.selection, parts.titleTo + 1, pos + callout.nodeSize - 1);
  if (caretInBody) tr.setSelection(TextSelection.create(tr.doc, parts.titleTo));
  if (!caretInBody || isOpen(parts.fold, current.flipped.has(pos))) {
    tr.setMeta(viewKey, { type: "flip", pos } satisfies ViewChange);
  }
  view.dispatch(tr);
}

function readCallout(node: ProseMirrorNode, pos: number) {
  const first = node.firstChild;
  const lead = first?.firstChild;
  if (first?.type.name !== "paragraph" || !lead?.isText) return null;
  if (lead.marks.some((mark) => mark.type.name === "escapedBrackets")) return null;
  const match = CALLOUT.exec(lead.text ?? "");
  if (!match) return null;
  const from = pos + 2;
  const end = from + first.content.size;
  let titleTo = end;
  first.forEach((child, offset) => {
    if (titleTo === end && child.type.name === "hardbreak") titleTo = from + offset;
  });
  const titleFrom = from + match[0].length;
  const type = match[1].toLowerCase();
  const name = type.charAt(0).toUpperCase() + type.slice(1).replaceAll("-", " ");
  const written = first.textBetween(titleFrom - from, titleTo - from).trim();
  return {
    from, titleFrom, titleTo, end, name,
    kind: CALLOUT_KINDS[type] ?? "note",
    fold: match[2],
    title: written || name,
    hasTitle: Boolean(written),
    hasBody: titleTo < end || node.childCount > 1,
  };
}

function touches(selection: { from: number; to: number } | null, from: number, to: number) {
  return selection !== null && selection.from <= to && selection.to >= from;
}

type Caret = { from: number; to: number } | null;

function drawCallout(
  node: ProseMirrorNode,
  pos: number,
  caret: Caret,
  flipped: ReadonlySet<number>,
): Decoration[] {
  const callout = readCallout(node, pos);
  if (!callout) return [];
  const { from, titleFrom, titleTo, end, kind } = callout;
  const foldable = callout.fold !== "" && callout.hasBody;
  const caretInBody = touches(caret, titleTo + 1, pos + node.nodeSize - 1);
  const open = !foldable || caretInBody || isOpen(callout.fold, flipped.has(pos));
  const decorations = [
    Decoration.node(pos, pos + node.nodeSize, {
      class: `oghma-callout${open ? "" : " is-closed"}`,
      "data-callout": kind,
    }),
    Decoration.widget(from, calloutHead({ ...callout, open: foldable ? open : null }, pos), {
      side: -1,
      key: ["callout", pos, kind, foldable, open, callout.title, callout.hasTitle].join(":"),
      ignoreSelection: true,
      stopEvent: () => true,
    }),
  ];
  if (!touches(caret, from, titleFrom - 1)) {
    decorations.push(Decoration.inline(from, titleFrom, { class: "oghma-syntax-hidden" }));
  }
  if (titleTo > titleFrom) {
    decorations.push(Decoration.inline(titleFrom, titleTo, { class: "oghma-callout-title" }));
  }
  if (titleTo < end) {
    decorations.push(
      Decoration.node(titleTo, titleTo + 1, { class: "oghma-callout-break" }),
      Decoration.inline(titleTo + 1, end, { class: "oghma-callout-body" }),
    );
  }
  return decorations;
}

function mediaWidget(
  media: { kind: "image" | "audio" | "video"; s3Key: string },
  name: string,
  width: string | null,
) {
  return () => {
    const element = media.kind === "image" ? document.createElement("img") : document.createElement(media.kind);
    element.className = "oghma-wiki-media";
    if (element instanceof HTMLImageElement) element.alt = name;
    else {
      element.controls = true;
      element.preload = "metadata";
      element.setAttribute("aria-label", name);
    }
    if (width) element.style.width = `${width}px`;
    void resolveStreamUrl(media.s3Key).then(
      (resolved) => { if ("value" in resolved) element.src = resolved.value; },
      () => undefined,
    );
    return element;
  };
}

function findWikiLinks(block: ProseMirrorNode, pos: number) {
  const text = block.textBetween(0, block.content.size, undefined, LEAF);
  return [...text.matchAll(WIKI_LINK)].flatMap((match) => {
    const start = match.index + match[1].length + 2;
    const link = parseWikiLink(match[2]);
    const pipe = match[2].indexOf("|");
    const targetEnd = start + (pipe < 0 ? match[2].length : pipe);
    let runs = 0;
    let literal = false;
    block.nodesBetween(match.index, start + match[2].length + 2, (node, at) => {
      literal ||= node.marks.some(({ type }) => ["inlineCode", "escapedBrackets", "link"].includes(type.name));
      if (at < targetEnd && at + node.nodeSize > start) runs += 1;
    });
    // [[__init__]] loses its underscores to bold, so its name isn't known here
    if (literal || runs !== 1) return [];
    const embed = match[1] === "!";
    const size = embed ? /^(\d{1,4})(?:x\d+)?$/.exec(link.alias ?? "")?.[1] ?? null : null;
    const alias = link.alias !== null && size === null;
    const address = match[2].slice(0, targetEnd - start);
    // drop the folders in front of a name, and the # of a heading in this note
    const label = alias
      ? start + pipe + 1
      : start + (link.target ? address.split("#")[0].lastIndexOf("/") + 1 : address.indexOf("#") + 1);
    return [{
      target: link.target,
      heading: link.heading,
      embed,
      size,
      from: pos + match.index,
      to: pos + match.index + match[0].length,
      labelFrom: pos + label,
      labelTo: pos + (alias ? start + match[2].length : targetEnd),
    }];
  });
}

function drawWikiLinks(
  block: ProseMirrorNode,
  pos: number,
  caret: Caret,
  links: ViewState["links"],
  labels: ObsidianLabels,
): Decoration[] {
  return findWikiLinks(block, pos).flatMap((link) => {
    if (touches(caret, link.from, link.to)) {
      return [Decoration.inline(link.from, link.to, { class: "oghma-wiki-source" })];
    }
    const found = link.target ? links.get(link.target) : undefined;
    if (link.embed && found?.status === "found" && found.media) {
      return [
        Decoration.inline(link.from, link.to, { class: "oghma-syntax-hidden" }),
        Decoration.widget(link.to, mediaWidget(found.media, link.target.split("/").at(-1) ?? "", link.size), {
          key: ["media", found.id, link.size].join(":"),
          side: 1,
        }),
      ];
    }
    const dead = found && found.status !== "found" ? labels[found.status] : null;
    const heading = link.heading ? { "data-heading": link.heading } : {};
    const attributes = dead
      ? { nodeName: "span", class: "oghma-wiki-link is-missing", title: dead }
      : found?.status === "found"
        ? { nodeName: "a", class: "oghma-wiki-link", href: buildInternalNoteHref(found.id), ...heading }
        : link.target
          ? { nodeName: "span", class: "oghma-wiki-link" }
          : { nodeName: "a", class: "oghma-wiki-link", href: "#", ...heading };
    return [
      Decoration.inline(link.from, link.labelFrom, { class: "oghma-syntax-hidden" }),
      Decoration.inline(link.labelFrom, link.labelTo, attributes),
      Decoration.inline(link.labelTo, link.to, { class: "oghma-syntax-hidden" }),
    ];
  });
}

function draw(
  { doc, selection }: EditorState,
  { links, flipped, focused }: Pick<ViewState, "links" | "flipped" | "focused">,
  labels: ObsidianLabels,
) {
  const caret = focused ? selection : null;
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "blockquote") decorations.push(...drawCallout(node, pos, caret, flipped));
    if (!node.isTextblock) return true;
    if (!node.type.spec.code) decorations.push(...drawWikiLinks(node, pos + 1, caret, links, labels));
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

function wikiTargets(doc: ProseMirrorNode): string[] {
  const targets = new Set<string>();
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (!node.type.spec.code) {
      for (const { target } of findWikiLinks(node, pos)) if (target) targets.add(target);
    }
    return false;
  });
  return [...targets];
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

function scrollToHeading(view: EditorView, heading: string): boolean {
  const wanted = plain(heading);
  let found: number | null = null;
  view.state.doc.descendants((node, pos) => {
    if (found === null && node.type.name === "heading" && plain(node.textContent) === wanted) found = pos;
    return found === null && !node.isTextblock;
  });
  const element = found === null ? null : view.nodeDOM(found);
  if (!(element instanceof HTMLElement)) return false;
  element.scrollIntoView({ block: "start" });
  return true;
}

// the linked note opens in its own editor, which picks this up once it has drawn
let nextHeading: { noteId: string; heading: string; expires: number } | null = null;

export function openAtHeading(noteId: string, heading: string | undefined) {
  nextHeading = heading ? { noteId, heading, expires: Date.now() + HEADING_WAIT_MS } : null;
}

export function showRequestedHeading(view: EditorView, noteId: string | undefined) {
  if (!nextHeading || nextHeading.noteId !== noteId) return;
  const { heading, expires } = nextHeading;
  nextHeading = null;
  if (Date.now() < expires) scrollToHeading(view, heading);
}

async function resolveLinks(noteId: string, targets: string[]) {
  const response = await fetch("/api/notes/wiki-links", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ noteId, targets }),
  });
  if (!response.ok) throw new Error(`Could not find linked notes: ${response.status}`);
  return wikiLinksResponseSchema.parse(await response.json()).links;
}

function linkResolver(view: EditorView, noteId: string | undefined) {
  const asked = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const ask = async () => {
    if (!noteId) return;
    const targets = wikiTargets(view.state.doc).filter((target) => !asked.has(target)).slice(0, 1000);
    if (targets.length === 0) return;
    targets.forEach((target) => asked.add(target));
    try {
      const links = await resolveLinks(noteId, targets);
      if (!closed) view.dispatch(view.state.tr.setMeta(viewKey, { type: "links", links } satisfies ViewChange));
    } catch {
      // offline or signed out: the links stay plain, and the next edit asks again
      targets.forEach((target) => asked.delete(target));
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void ask(), RESOLVE_DELAY_MS);
  };
  schedule();
  return {
    update: (_view: EditorView, before: EditorState) => {
      if (!before.doc.eq(view.state.doc)) schedule();
    },
    destroy: () => {
      closed = true;
      clearTimeout(timer);
    },
  };
}

function setFocused(view: EditorView, focused: boolean) {
  if (viewKey.getState(view.state)?.focused === focused) return false;
  view.dispatch(view.state.tr.setMeta(viewKey, { type: "focus", focused } satisfies ViewChange));
  return false;
}

const closest = (event: Event, selector: string) =>
  event.target instanceof Element ? event.target.closest<HTMLElement>(selector) : null;

export function obsidianView({ labels, noteId, onDeadLink }: ObsidianViewOptions) {
  return $prose(() => new Plugin<ViewState>({
    key: viewKey,
    state: {
      init: (_config, state) => {
        const empty = { links: new Map<string, WikiResolution>(), flipped: new Set<number>(), focused: false };
        return { ...empty, decorations: draw(state, empty, labels) };
      },
      apply: (tr, previous, _before, state) => {
        const change: ViewChange | undefined = tr.getMeta(viewKey);
        if (!change && !tr.docChanged && !tr.selectionSet) return previous;
        const flipped = tr.docChanged
          ? new Set([...previous.flipped].map((pos) => tr.mapping.map(pos)))
          : new Set(previous.flipped);
        if (change?.type === "flip" && !flipped.delete(change.pos)) flipped.add(change.pos);
        const next = {
          flipped,
          links: change?.type === "links"
            ? new Map([...previous.links, ...Object.entries(change.links)])
            : previous.links,
          focused: change?.type === "focus" ? change.focused : previous.focused,
        };
        return { ...next, decorations: draw(state, next, labels) };
      },
    },
    view: (view) => linkResolver(view, noteId),
    props: {
      decorations: (state) => viewKey.getState(state)?.decorations,
      handleDOMEvents: {
        focus: (view) => setFocused(view, true),
        blur: (view) => setFocused(view, false),
        // moving the caret into a link shows its source, which would replace
        // the link before the click arrives
        mousedown: (_view, event) => {
          const inside = closest(event, ".oghma-wiki-link, .oghma-callout.is-closed .oghma-callout-title");
          if (inside && event.button === 0) event.preventDefault();
          return Boolean(inside && event.button === 0);
        },
        click: (view, event) => {
          const link = closest(event, ".oghma-wiki-link");
          if (link) {
            event.preventDefault();
            if (link.classList.contains("is-missing")) onDeadLink(link.title);
            else if (link.getAttribute("href") === "#") scrollToHeading(view, link.dataset.heading ?? "");
            return true;
          }
          const title = closest(event, ".oghma-callout.is-closed .oghma-callout-title");
          if (!title) return false;
          title.closest("p")?.querySelector<HTMLElement>(".oghma-callout-head")?.click();
          return true;
        },
      },
    },
  }));
}
