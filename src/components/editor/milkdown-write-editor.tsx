"use client";

import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/classic.css";
import "katex/dist/katex.min.css";
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState, type Ref } from "react";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { ManualCardDialog } from "@/components/notes/manual-note-cards";
import NoteReferencePicker, { type NoteOption } from "./note-reference-picker";
import { milkdownLocale, milkdownMenus } from "./milkdown-menus";
import { codeBlockWithMeta, escapedBrackets, keepObsidianSyntax } from "./milkdown-obsidian";
import { obsidianView, openAtHeading, showRequestedHeading } from "./milkdown-obsidian-view";
import { createPortal } from "react-dom";
import { languages } from "@codemirror/language-data";
import { oneDark } from "@codemirror/theme-one-dark";
// "@milkdown/crepe" itself also brings its AI and MDX features, which notes don't use
import { CrepeBuilder } from "@milkdown/crepe/builder";
import { blockEdit } from "@milkdown/crepe/feature/block-edit";
import { codeMirror } from "@milkdown/crepe/feature/code-mirror";
import { cursor } from "@milkdown/crepe/feature/cursor";
import { imageBlock } from "@milkdown/crepe/feature/image-block";
import { latex } from "@milkdown/crepe/feature/latex";
import { linkTooltip } from "@milkdown/crepe/feature/link-tooltip";
import { listItem } from "@milkdown/crepe/feature/list-item";
import { placeholder as placeholderFeature } from "@milkdown/crepe/feature/placeholder";
import { table } from "@milkdown/crepe/feature/table";
import { toolbar } from "@milkdown/crepe/feature/toolbar";
import { topBar } from "@milkdown/crepe/feature/top-bar";
import { editorViewCtx } from "@milkdown/kit/core";
import { uploadConfig } from "@milkdown/kit/plugin/upload";
import { linkSchema } from "@milkdown/kit/preset/commonmark";
import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { Plugin } from "@milkdown/kit/prose/state";
import { $prose } from "@milkdown/kit/utils";
import DOMPurify from "dompurify";
import MermaidInlineViewer from "@/lib/markdown/components/mermaid-inline-viewer";
import MermaidViewerDialog from "@/lib/markdown/components/mermaid-viewer-dialog";
import { markdownSanitizeSchema } from "@/lib/markdown/sanitize-schema";
import {
  buildInternalNoteHref,
  parseInternalNoteHref,
} from "@/lib/notes/internal-links";
import { joinFrontmatter, splitFrontmatter } from "@/lib/notes/frontmatter";
import usePortalStore from "@/lib/notes/state/portal";
import { isPdfFile, uploadFileBeside } from "@/lib/notes/utils/upload-beside";
import { toast } from "sonner";

interface MilkdownWriteEditorProps {
  flushRef?: Ref<() => void>;
  value: string;
  onChange: (value: string, programmaticUpdate?: boolean) => void;
  onSave?: () => void;
  placeholder?: string;
  currentNoteId?: string;
  onOpenNote?: (noteId: string) => void;
}

export interface MermaidPortal {
  id: string;
  host: HTMLElement;
  source: string;
}

export function collectMermaidPortals(
  root: HTMLElement,
  sources: ReadonlyMap<string, string>,
) {
  const portals: MermaidPortal[] = [];
  root
    .querySelectorAll<HTMLElement>("[data-oghma-mermaid-host]")
    .forEach((host) => {
      const id = host.dataset.oghmaMermaidHost;
      if (!id) return;
      const source = sources.get(id);
      if (!source) return;
      portals.push({ id, host, source });
    });
  return portals;
}

// the caller reads the result straight back, so this can't wait for an IME
function replaceExternalMarkdown(crepe: CrepeBuilder, markdown: string) {
  crepe.setMarkdown(markdown, { addToHistory: false, deferWhileComposing: false });
}

export function shouldApplyExternalMarkdown(
  value: string,
  lastLocallyEmittedValue: string | null,
) {
  return value !== lastLocallyEmittedValue;
}

const COPY_ICON = `<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="6" y="6" width="10" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M4 13H3.5A1.5 1.5 0 0 1 2 11.5v-8A1.5 1.5 0 0 1 3.5 2h8A1.5 1.5 0 0 1 13 3.5V4" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>`;
const CHECK_ICON = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const WRAP_ICON = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h11a3 3 0 0 1 0 6H7m0 0 3-3m-3 3 3 3M3 15h2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
let mermaidPreviewSequence = 0;
function nextMermaidPreviewId() {
  mermaidPreviewSequence += 1;
  return `oghma-mermaid-preview-${Date.now()}-${mermaidPreviewSequence}`;
}

export function createMermaidPreviewHost(previewId: string) {
  const host = document.createElement("div");
  host.dataset.oghmaMermaidHost = previewId;
  host.contentEditable = "false";
  return host;
}

const LANGUAGE_NAMES: Record<string, string> = {
  js: "JavaScript",
  javascript: "JavaScript",
  jsx: "JSX",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  css: "CSS",
  html: "HTML",
  json: "JSON",
  md: "Markdown",
  markdown: "Markdown",
  py: "Python",
  python: "Python",
  diff: "Diff",
  mermaid: "Mermaid",
  sh: "Shell",
  bash: "Shell",
};

const INLINE_HTML_TAGS = new Set(["mark", "kbd", "sup", "sub"]);

function sanitizeRawHtml(value: string): string {
  const allowedAttributes = new Set<string>();
  Object.values(markdownSanitizeSchema.attributes ?? {}).forEach((attributes) => {
    attributes?.forEach((attribute) => {
      if (typeof attribute === "string") allowedAttributes.add(attribute);
      else if (Array.isArray(attribute) && typeof attribute[0] === "string") {
        allowedAttributes.add(attribute[0]);
      }
    });
  });

  return DOMPurify.sanitize(value, {
    ALLOWED_TAGS: markdownSanitizeSchema.tagNames ?? [],
    ALLOWED_ATTR: [...allowedAttributes],
  });
}

export function createSafeHtmlPreview(value: string): HTMLElement | null {
  const trimmed = value.trim();
  const isCompleteElement =
    /^<([a-z][\w-]*)\b[^>]*>[\s\S]*<\/\1>$/i.test(trimmed) ||
    /^<(?:img|hr|br)\b[^>]*\/?\s*>$/i.test(trimmed);
  if (!isCompleteElement) return null;

  const sanitized = sanitizeRawHtml(value);
  if (!sanitized.trim()) return null;

  const preview = document.createElement("span");
  preview.className = "oghma-html-preview";
  preview.contentEditable = "false";
  preview.dataset.rawHtml = value;
  preview.setAttribute("aria-label", "Rendered HTML. Double-click to show source.");
  preview.innerHTML = sanitized;
  preview.addEventListener("dblclick", () => {
    const showingSource = preview.dataset.showSource === "true";
    preview.dataset.showSource = String(!showingSource);
    preview.textContent = showingSource ? "" : value;
    if (showingSource) preview.innerHTML = sanitized;
  });
  return preview;
}

function rawHtmlDecorations(doc: ProseMirrorNode) {
  const decorations: Decoration[] = [];

  doc.descendants((parent, parentPos) => {
    if (!parent.isTextblock) return true;

    const openTags = new Map<string, number[]>();
    parent.forEach((node, offset) => {
      if (node.type.name !== "html") return;
      const value = String(node.attrs.value ?? "").trim();
      const match = /^<(\/)?([a-z][\w-]*)\s*>$/i.exec(value);
      if (!match) return;
      const tag = match[2].toLowerCase();
      if (!INLINE_HTML_TAGS.has(tag)) return;

      const pos = parentPos + 1 + offset;
      decorations.push(
        Decoration.node(pos, pos + node.nodeSize, {
          class: "oghma-html-token-hidden",
        }),
      );

      if (!match[1]) {
        const positions = openTags.get(tag) ?? [];
        positions.push(pos + node.nodeSize);
        openTags.set(tag, positions);
        return;
      }

      const positions = openTags.get(tag);
      const from = positions?.pop();
      if (from !== undefined && from < pos) {
        decorations.push(
          Decoration.inline(from, pos, { class: `oghma-html-${tag}` }),
        );
      }
    });
    return false;
  });

  return DecorationSet.create(doc, decorations);
}

const safeRawHtmlPlugin = $prose(
  () =>
    new Plugin({
      props: {
        decorations: (state) => rawHtmlDecorations(state.doc),
        nodeViews: {
          html: (node) => {
            const preview = createSafeHtmlPreview(String(node.attrs.value ?? ""));
            if (preview) return { dom: preview };

            const source = document.createElement("span");
            source.dataset.type = "html";
            source.dataset.value = String(node.attrs.value ?? "");
            source.textContent = String(node.attrs.value ?? "");
            return { dom: source };
          },
        },
      },
    }),
);

function iconButton(label: string, className: string, icon: string) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = icon;
  return button;
}

function removeControlText(button: HTMLButtonElement) {
  const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!(node instanceof Text)) continue;
    if (!(node.parentElement?.closest("svg"))) textNodes.push(node);
  }
  textNodes.forEach((node) => node.remove());
}

export function enhanceMilkdownCodeBlocks(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>(".milkdown-code-block").forEach((block) => {
    const languageButton = block.querySelector<HTMLButtonElement>(".language-button");
    if (languageButton && !languageButton.dataset.oghmaEnhanced) {
      const language = languageButton.childNodes[0]?.textContent?.trim() || "Text";
      const label = LANGUAGE_NAMES[language.toLowerCase()] ?? language;
      block.dataset.oghmaLanguage = language.toLowerCase();
      languageButton.title = `Language: ${label}`;
      languageButton.setAttribute("aria-label", `Code language: ${label}. Change language`);
      languageButton.dataset.oghmaEnhanced = "true";
    }

    const codeMirrorHost = block.querySelector<HTMLElement>(".codemirror-host");
    if (codeMirrorHost) {
      const renderedLines = block.querySelectorAll(".cm-content .cm-line").length;
      const placeholder = block.querySelector<HTMLElement>(
        ".milkdown-code-block-placeholder",
      );
      const sourceLines = (placeholder?.textContent?.split("\n").length ?? 0);
      const lineCount = Math.max(renderedLines, sourceLines, 1);
      codeMirrorHost.style.setProperty(
        "--oghma-code-host-min-height",
        `${lineCount * 1.5 + 1}rem`,
      );
    }

    const controls = block.querySelector<HTMLElement>(".tools-button-group");
    if (!controls) return;

    const content = block.querySelector<HTMLElement>(".cm-content");
    let wrap = controls.querySelector<HTMLButtonElement>(".oghma-code-wrap");
    if (!wrap) {
      wrap = iconButton("Wrap lines", "oghma-code-wrap", WRAP_ICON);
      wrap.setAttribute("aria-pressed", "false");
      wrap.addEventListener("click", () => {
        const pressed = wrap?.getAttribute("aria-pressed") !== "true";
        wrap?.setAttribute("aria-pressed", String(pressed));
        if (wrap) wrap.title = pressed ? "Stop wrapping lines" : "Wrap lines";
        content?.classList.toggle("cm-lineWrapping", pressed);
      });
      controls.prepend(wrap);
    }
    content?.classList.toggle(
      "cm-lineWrapping",
      wrap.getAttribute("aria-pressed") === "true",
    );

    const copy = controls.querySelector<HTMLButtonElement>(
      "button:not(.oghma-code-wrap):not(.preview-toggle-button)",
    );
    if (copy && !copy.dataset.oghmaEnhanced) {
      const copyLabel =
        block.dataset.oghmaLanguage === "mermaid"
          ? "Copy Mermaid source"
          : "Copy code";
      copy.classList.add("oghma-code-copy");
      // both icons stay mounted so .icon-swap can blur one into the other
      copy.innerHTML = `<span class="icon-swap" data-swapped="false" aria-hidden="true">${COPY_ICON}${CHECK_ICON}</span>`;
      const swap = copy.querySelector<HTMLElement>(".icon-swap");
      copy.title = copyLabel;
      copy.setAttribute("aria-label", copyLabel);
      copy.addEventListener("click", () => {
        swap?.setAttribute("data-swapped", "true");
        copy.title = "Copied";
        copy.setAttribute(
          "aria-label",
          block.dataset.oghmaLanguage === "mermaid"
            ? "Mermaid source copied"
            : "Code copied",
        );
        window.setTimeout(() => {
          if (!copy.isConnected) return;
          swap?.setAttribute("data-swapped", "false");
          copy.title = copyLabel;
          copy.setAttribute("aria-label", copyLabel);
        }, 1600);
      });
      copy.dataset.oghmaEnhanced = "true";
    }

    const previewToggle = controls.querySelector<HTMLButtonElement>(
      ".preview-toggle-button",
    );
    if (previewToggle) {
      const controlText = previewToggle.textContent ?? "";
      const label = controlText.includes("Edit")
        ? "Edit diagram source"
        : controlText.includes("Hide")
          ? "Hide diagram preview"
          : previewToggle.getAttribute("aria-label");
      if (label) {
        previewToggle.title = label;
        previewToggle.setAttribute("aria-label", label);
      }
      removeControlText(previewToggle);
    }
  });
}

function insertUploadedLink(
  crepe: CrepeBuilder,
  uploaded: { noteId: string; title: string },
  dropPos: number | null,
  docAtDrop: ProseMirrorNode,
) {
  crepe.editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    const { state } = view;
    // the drop point is only trustworthy while the document is unchanged
    const pos = dropPos !== null && state.doc === docAtDrop
      ? Math.min(dropPos, state.doc.content.size)
      : state.selection.from;
    const label = uploaded.title;
    const mark = linkSchema.type(ctx).create({
      href: buildInternalNoteHref(uploaded.noteId),
      title: null,
    });
    // keep the link off the end of the word it was dropped after
    const previous = state.doc.textBetween(Math.max(0, pos - 1), pos);
    const start = previous && !/\s/.test(previous) ? pos + 1 : pos;
    const tr = state.tr
      .insertText(`${start > pos ? " " : ""}${label} `, pos)
      .addMark(start, start + label.length, mark)
      .removeStoredMark(mark.type);
    view.dispatch(tr.scrollIntoView());
  });
}

export default function MilkdownWriteEditor({
  flushRef,
  value,
  onChange,
  onSave,
  placeholder = "Start writing...",
  currentNoteId,
  onOpenNote,
}: MilkdownWriteEditorProps) {
  const { t } = useI18n();
  const [cardDraft, setCardDraft] = useState<{ noteId: string; quote: string } | null>(null);
  const makeCard = () => {
    if (!currentNoteId || !crepeRef.current) return;
    const quote = crepeRef.current.editor.action((ctx) => {
      const { doc, selection } = ctx.get(editorViewCtx).state;
      return doc.textBetween(selection.from, selection.to, "\n").trim();
    });
    if (!quote) { toast.info(t("cards.select")); return; }
    if (quote.length > 5000) { toast.error(t("cards.too_long")); return; }
    setCardDraft({ noteId: currentNoteId, quote });
  };
  const rootRef = useRef<HTMLDivElement>(null);
  const crepeRef = useRef<CrepeBuilder | null>(null);
  const latestValueRef = useRef(value);
  // Milkdown would turn frontmatter into a rule and a paragraph, so it only
  // ever sees the body and every emitted value gets the frontmatter back
  const frontmatterRef = useRef(splitFrontmatter(value).frontmatter);
  const lastLocallyEmittedValueRef = useRef<string | null>(null);
  const lastDocumentMarkdownRef = useRef<string | null>(null);
  const pickerSelectionRef = useRef({ from: 0, to: 0 });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [expandedMermaid, setExpandedMermaid] = useState<string | null>(null);
  const [mermaidPortals, setMermaidPortals] = useState<MermaidPortal[]>([]);
  const preview = usePortalStore((state) => state.preview);
  const publishCurrentMarkdown = (published?: string) => {
    const markdown = published ?? crepeRef.current?.getMarkdown();
    if (markdown === undefined || markdown === lastDocumentMarkdownRef.current) return;
    // the debounced listener can lag behind an immediate save or blur
    lastDocumentMarkdownRef.current = markdown;
    const full = joinFrontmatter(frontmatterRef.current, markdown);
    lastLocallyEmittedValueRef.current = full;
    onChange(full, false);
  };

  const uploadWithToast = async (file: File) => {
    if (!currentNoteId) return null;
    const toastId = toast.loading(`Uploading ${file.name}…`);
    const uploaded = await uploadFileBeside(file, currentNoteId).catch(() => null);
    if (uploaded) toast.success(`Added ${file.name}`, { id: toastId });
    else toast.error(`Could not upload ${file.name}. Your note was not changed. Check your connection and try again.`, { id: toastId });
    return uploaded;
  };

  // Milkdown callbacks registered once at mount reach the latest props through
  // these effect events
  const openPicker = useEffectEvent((from: number, to: number) => {
    pickerSelectionRef.current = { from, to };
    setPickerOpen(true);
  });
  const uploadImage = useEffectEvent(async (file: File) => (await uploadWithToast(file))?.url ?? "");
  const openSelectedCard = useEffectEvent(() => makeCard());
  const publishIfCurrent = useEffectEvent((markdown: string) => {
    if (markdown === crepeRef.current?.getMarkdown()) publishCurrentMarkdown(markdown);
  });
  const readMountOptions = useEffectEvent(() => ({
    defaultValue: splitFrontmatter(value).body,
    placeholderText: placeholder,
    makeCardLabel: t("cards.shortcut"),
    noteId: currentNoteId,
    translate: t,
  }));

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const mermaidSources = new Map<string, string>();

    const syncBlocks = () => {
      enhanceMilkdownCodeBlocks(root);
      // Crepe wraps each li in a div. expose one item directly under the list
      for (const item of root.querySelectorAll(".milkdown-list-item-block > li:not([role])")) {
        item.parentElement?.setAttribute("role", "listitem");
        item.setAttribute("role", "none");
      }
      const next = collectMermaidPortals(root, mermaidSources);

      setMermaidPortals((current) => {
        const unchanged =
          current.length === next.length &&
          current.every(
            (entry, index) =>
              entry.id === next[index]?.id &&
              entry.host === next[index]?.host &&
              entry.source === next[index]?.source,
          );
        return unchanged ? current : next;
      });
    };

    const { defaultValue, placeholderText, makeCardLabel, noteId, translate } = readMountOptions();
    const menus = milkdownMenus(translate, (from, to) => openPicker(from, to));
    const crepe = new CrepeBuilder({
      root,
      ariaLabel: translate("Note editor"),
      locale: milkdownLocale(translate),
      defaultValue,
      // blocks nobody edited are saved exactly as they were written
      preserveSource: true,
      exclude: ["Footnote"],
    });
    // the order Crepe adds them in, which decides which plugin sees a key first
    crepe
      .addFeature(cursor)
      .addFeature(listItem)
      .addFeature(linkTooltip)
      // the default is a blob: URL, which stops working on reload
      .addFeature(imageBlock, { onUpload: (file) => uploadImage(file) })
      .addFeature(blockEdit, menus.blockEdit)
      .addFeature(placeholderFeature, { text: placeholderText })
      .addFeature(toolbar, {
        buildToolbar: (builder) => {
          builder.addGroup("cards", makeCardLabel).addItem("make-card", {
            icon: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 12h8M12 8v8"/></svg>',
            label: makeCardLabel,
            active: () => false,
            onRun: () => openSelectedCard(),
          });
        },
      })
      .addFeature(codeMirror, {
        theme: oneDark,
        languages: [...languages],
        copyIcon: COPY_ICON,
        copyText: "",
        previewOnlyByDefault: true,
        renderPreview: (language, content) => {
          if (language.toLowerCase() !== "mermaid" || !content.trim()) return null;
          const previewId = nextMermaidPreviewId();
          mermaidSources.set(previewId, content);
          return createMermaidPreviewHost(previewId);
        },
      })
      .addFeature(table)
      .addFeature(latex)
      .addFeature(topBar, menus.topBar);
    // a failed upload has no URL, and Crepe would insert an empty image for it
    crepe.editor.config((ctx) => {
      ctx.update(uploadConfig.key, (config) => ({
        ...config,
        uploader: async (...args) => {
          const nodes = await config.uploader(...args);
          return Array.isArray(nodes) ? nodes.filter((node) => node.attrs.src) : nodes;
        },
      }));
    });
    crepe.editor.config(keepObsidianSyntax);
    crepe.editor.use(safeRawHtmlPlugin).use(codeBlockWithMeta).use(escapedBrackets);
    crepe.editor.use(obsidianView({
      labels: {
        missing: translate("No note matches this link"),
        several: translate("More than one note matches this link"),
      },
      noteId,
      onDeadLink: (message) => toast.info(message),
    }));

    crepe.on((listener) => {
      listener.markdownUpdated((_ctx, markdown) => {
        // Milkdown may normalize Markdown while mounting or rendering content.
        // Only a change from the rendered document represents a new edit.
        publishIfCurrent(markdown);
      });
    });

    let observer: MutationObserver | null = null;
    let enhanceFrame = 0;
    let disposed = false;
    const handleBeforeInput = (event: InputEvent) => {
      if (event.data !== "[") return;
      const view = crepe.editor.ctx.get(editorViewCtx);
      const { from, empty } = view.state.selection;
      if (
        !empty ||
        from < 1 ||
        view.state.doc.textBetween(from - 1, from) !== "["
      ) {
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();
      view.dispatch(view.state.tr.delete(from - 1, from));
      openPicker(from - 1, from - 1);
    };
    root.addEventListener("beforeinput", handleBeforeInput, true);
    void crepe.create().then(() => {
      if (disposed || !root.isConnected) {
        void crepe.destroy();
        return;
      }
      crepeRef.current = crepe;
      const latest = splitFrontmatter(latestValueRef.current);
      frontmatterRef.current = latest.frontmatter;
      if (crepe.getMarkdown() !== latest.body) {
        replaceExternalMarkdown(crepe, latest.body);
      }
      lastDocumentMarkdownRef.current = crepe.getMarkdown();
      syncBlocks();
      crepe.editor.action((ctx) => showRequestedHeading(ctx.get(editorViewCtx), noteId));
      // ProseMirror mutates the DOM on most keystrokes and every pass walks
      // all code blocks, so run at most one pass per frame
      observer = new MutationObserver(() => {
        if (enhanceFrame) return;
        enhanceFrame = requestAnimationFrame(() => {
          enhanceFrame = 0;
          syncBlocks();
        });
      });
      observer.observe(root, { childList: true, subtree: true });
    });

    return () => {
      disposed = true;
      observer?.disconnect();
      cancelAnimationFrame(enhanceFrame);
      root.removeEventListener("beforeinput", handleBeforeInput, true);
      crepeRef.current = null;
      mermaidSources.clear();
      void crepe.destroy();
    };
  }, []);

  useEffect(() => {
    latestValueRef.current = value;
    const crepe = crepeRef.current;
    if (
      !crepe ||
      !shouldApplyExternalMarkdown(value, lastLocallyEmittedValueRef.current)
    ) {
      return;
    }
    lastLocallyEmittedValueRef.current = null;
    const { frontmatter, body } = splitFrontmatter(value);
    frontmatterRef.current = frontmatter;
    if (crepe.getMarkdown() !== body) replaceExternalMarkdown(crepe, body);
    lastDocumentMarkdownRef.current = crepe.getMarkdown();
  }, [value]);

  // the picker's input unmounts on close, so focus goes back to the caret
  const closePicker = () => {
    setPickerOpen(false);
    crepeRef.current?.editor.action((ctx) => ctx.get(editorViewCtx).focus());
  };

  const insertNoteReference = (note: NoteOption) => {
    const crepe = crepeRef.current;
    if (!crepe) return;

    crepe.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const { from, to } = pickerSelectionRef.current;
      const safeFrom = Math.min(from, view.state.doc.content.size);
      const safeTo = Math.min(to, view.state.doc.content.size);
      const label = note.title || t("Untitled");
      const mark = linkSchema.type(ctx).create({
        href: buildInternalNoteHref(note.id),
        title: null,
      });
      const transaction =
        safeFrom === safeTo
          ? view.state.tr
              .insertText(label, safeFrom)
              .addMark(safeFrom, safeFrom + label.length, mark)
          : view.state.tr.addMark(safeFrom, safeTo, mark);
      view.dispatch(transaction.scrollIntoView());
      view.focus();
    });
    setPickerOpen(false);
  };

  // dropped or pasted PDFs become their own notes next to this one, linked
  // where they were dropped. the link opens the PDF in the other pane
  const attachPdfs = async (files: File[], dropPos: number | null) => {
    if (!currentNoteId) return;
    const crepe = crepeRef.current;
    if (!crepe) return;
    const docAtDrop = crepe.editor.action((ctx) => ctx.get(editorViewCtx).state.doc);

    for (const file of files) {
      const uploaded = await uploadWithToast(file);
      if (!uploaded) continue;
      const current = crepeRef.current;
      if (!current) return;
      insertUploadedLink(current, uploaded, dropPos, docAtDrop);
      dropPos = null;
    }
  };

  useImperativeHandle(flushRef, () => publishCurrentMarkdown);
  return (
    <div
      className="oghma-milkdown-editor mobile-dock-clearance relative h-full min-h-0 overflow-auto bg-app-page"
      onBlurCapture={() => publishCurrentMarkdown()}
      onKeyDownCapture={(event) => {
        // opening a menu with a pointer leaves focus in the document
        if (
          event.key === "Escape" &&
          event.target instanceof Element &&
          event.target.matches(".ProseMirror")
        ) {
          const menu = rootRef.current?.querySelector<HTMLButtonElement>(
            '.milkdown-top-bar button[aria-expanded="true"]',
          );
          if (menu) {
            event.preventDefault();
            event.stopPropagation();
            menu.click();
            return;
          }
        }
        if (event.target instanceof Element && rootRef.current?.contains(event.target) && (event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "k" && !cardDraft) {
          event.preventDefault();
          event.stopPropagation();
          makeCard();
          return;
        }
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          publishCurrentMarkdown();
          onSave?.();
        }
      }}
      onDropCapture={(event) => {
        const pdfs = Array.from(event.dataTransfer.files).filter(isPdfFile);
        if (pdfs.length === 0 || !currentNoteId) return;
        // preventDefault alone makes ProseMirror skip the drop while its drop
        // cursor still hears it and clears itself; stopping propagation here
        // would leave the cursor drawn
        event.preventDefault();
        const dropPos = crepeRef.current?.editor.action((ctx) =>
          ctx.get(editorViewCtx).posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null,
        ) ?? null;
        void attachPdfs(pdfs, dropPos);
      }}
      onPasteCapture={(event) => {
        const pdfs = Array.from(event.clipboardData.files).filter(isPdfFile);
        if (pdfs.length === 0 || !currentNoteId) return;
        event.preventDefault();
        void attachPdfs(pdfs, null);
      }}
      onClickCapture={(event) => {
        const anchor =
          event.target instanceof Element
            ? event.target.closest<HTMLAnchorElement>("a[href]")
            : null;
        const noteId = parseInternalNoteHref(anchor?.getAttribute("href"));
        if (!noteId) return;
        event.preventDefault();
        if (event.metaKey || event.ctrlKey) {
          window.open(buildInternalNoteHref(noteId), "_blank");
        } else {
          openAtHeading(noteId, anchor?.dataset.heading);
          onOpenNote?.(noteId);
        }
      }}
      onMouseOver={(event) => {
        const anchor =
          event.target instanceof Element
            ? event.target.closest<HTMLAnchorElement>("a[href]")
            : null;
        const noteId = parseInternalNoteHref(anchor?.getAttribute("href"));
        if (!anchor || !noteId) return;
        preview.cancelClose();
        preview.setAnchor(anchor);
        preview.setData({ id: noteId });
        preview.open();
      }}
      onMouseOut={(event) => {
        const anchor =
          event.target instanceof Element
            ? event.target.closest<HTMLAnchorElement>("a[href]")
            : null;
        if (!parseInternalNoteHref(anchor?.getAttribute("href"))) return;
        preview.scheduleClose();
      }}
    >
      {cardDraft && <ManualCardDialog noteId={cardDraft.noteId} sourceQuote={cardDraft.quote} onClose={() => setCardDraft(null)} />}
      <div ref={rootRef} className="mx-auto min-h-full" />
      {mermaidPortals.map(({ id, host, source }) =>
        createPortal(
          <MermaidInlineViewer
            source={source}
            onExpand={() => setExpandedMermaid(source)}
            onEdit={() => {
              host
                .closest(".milkdown-code-block")
                ?.querySelector<HTMLButtonElement>(".preview-toggle-button")
                ?.click();
            }}
          />,
          host,
          id,
        ),
      )}
      <MermaidViewerDialog
        open={expandedMermaid !== null}
        source={expandedMermaid ?? ""}
        onClose={() => setExpandedMermaid(null)}
      />
      {pickerOpen && (
        <div className="sticky bottom-4 z-50 mx-auto w-[min(28rem,calc(100%-2rem))] rounded-radius-lg shadow-float"
          role="dialog" aria-label={t("Reference note")}>
          <NoteReferencePicker
            currentNoteId={currentNoteId}
            onPick={insertNoteReference}
            onClose={closePicker}
          />
        </div>
      )}
    </div>
  );
}
