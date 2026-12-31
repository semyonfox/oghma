import type { Ctx } from "@milkdown/kit/ctx";
import { remarkPluginsCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { codeBlockSchema } from "@milkdown/kit/preset/commonmark";
import { $markSchema } from "@milkdown/kit/utils";
import type { Literal, Node, Parent } from "unist";

// remark escapes these because plain Markdown gives them no meaning, which
// breaks them in Obsidian. a complete link keeps its target exactly as typed
const ESCAPED_WIKI_LINK = /\\\[\\\[((?:\\[^[\]\n]|[^\\[\]\n])+)\]\]/g;
// a target holding markup, like [[__init__]], is split over several text nodes
const ESCAPED_WIKI_OPENING = /\\\[\\\[/g;
const ESCAPED_CARET_GROUP = /\\\[(\^[^[\]\n]+)\]/g;
const ESCAPED_CALLOUT = /^\\\[!(?=[\w-]+\])/;
// a pipe is only ever escaped in a table cell, where Obsidian needs it too
const ESCAPE = /\\([!-/:-@[-`{}~])/g;

const SOURCE_CHARACTERS = /\\[!-/:-@[-`{-~]|[^]/g;

/** which "[[" or "[^" in a piece of Markdown were written with a backslash, in order */
function escapedOpenings(source: string): boolean[] {
  const characters = source.match(SOURCE_CHARACTERS) ?? [];
  const openings: boolean[] = [];
  for (let at = 1; at < characters.length; at += 1) {
    const pair = [characters[at - 1], characters[at]];
    if (pair[0] !== "[" && pair[0] !== "\\[") continue;
    if (pair[1] !== "[" && pair[1] !== "\\[" && pair[1] !== "^") continue;
    openings.push(pair.includes("\\["));
    at += 1;
  }
  return openings;
}

const isText = (node: Node): node is Literal & { value: string } =>
  node.type === "text" && "value" in node && typeof node.value === "string";
const isParent = (node: Node): node is Parent => "children" in node;

function splitEscapedBrackets(node: Literal & { value: string }, source: string, opensQuote: boolean): Node[] {
  const { value } = node;
  const written = source.slice(node.position?.start.offset, node.position?.end.offset);
  const found = [...value.matchAll(/\[(?:\[|\^)/g)].map(({ index }) => ({
    index,
    length: value[index + 1] === "^" ? 1 : 2,
  }));
  const escaped = escapedOpenings(written);
  // a bracket written as an entity can't be lined up with the source
  const brackets = found.length === escaped.length ? found.filter((_bracket, at) => escaped[at]) : [];
  if (opensQuote && value.startsWith("[!") && written.startsWith("\\[!")) brackets.unshift({ index: 0, length: 1 });
  if (!node.position || brackets.length === 0) return [node];
  const parts: Array<Literal & { value: string }> = [];
  let end = 0;
  for (const { index, length } of brackets) {
    if (index > end) parts.push({ type: "text", value: value.slice(end, index) });
    end = index + length;
    parts.push({ type: "escapedBrackets", value: value.slice(index, end) });
  }
  if (end < value.length) parts.push({ type: "text", value: value.slice(end) });
  return parts;
}

function findEscapedBrackets(parent: Parent, source: string, inQuote = false) {
  parent.children = parent.children.flatMap((child, index) => {
    if (isText(child)) return splitEscapedBrackets(child, source, inQuote && index === 0);
    // brackets in a link's label are always written escaped
    if (isParent(child) && child.type !== "link") findEscapedBrackets(child, source, inQuote || child.type === "blockquote");
    return [child];
  });
}

/** brackets someone escaped on purpose, so \[[text]] isn't turned into a link */
export const escapedBrackets = $markSchema("escapedBrackets", () => ({
  priority: 100,
  parseDOM: [{ tag: "span[data-escaped-brackets]" }],
  toDOM: () => ["span", { "data-escaped-brackets": "" }, 0],
  parseMarkdown: {
    match: (node) => node.type === "escapedBrackets",
    runner: (state, node, type) => {
      state.openMark(type);
      if (typeof node.value === "string") state.addText(node.value);
      state.closeMark(type);
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === "escapedBrackets",
    runner: (state, mark, node) => {
      state.withMark(mark, "escapedBrackets", node.text ?? "");
      return true;
    },
  },
}));

export function keepObsidianSyntax(ctx: Ctx) {
  // first in line, because later plugins split text and drop its position
  ctx.update(remarkPluginsCtx, (plugins) => [
    { plugin: () => (tree, file) => findEscapedBrackets(tree, String(file)), options: {} },
    ...plugins,
  ]);
  ctx.update(remarkStringifyOptionsCtx, (options) => {
    const writeText = options.handlers?.text;
    if (!writeText) return options;
    const writeEscapedBrackets: typeof writeText = (node, _parent, state, info) => state.safe(node.value, info);
    return {
      ...options,
      handlers: {
        ...options.handlers,
        escapedBrackets: writeEscapedBrackets,
        text: (node, parent, state, info) => {
          const written = writeText(node, parent, state, info);
          // Enter in front of a space leaves one at the start of a line, where
          // Markdown can only hold it as an entity
          const text = info.before === "\n" ? written.replace(/^(?:&#x20;)+/, "") : written;
          // an unescaped bracket inside a link's label would end the link early
          if (state.stack.includes("label")) return text;
          const linked = text
            .replace(ESCAPED_WIKI_LINK, (_match, target: string) => `[[${target.replace(ESCAPE, "$1")}]]`)
            .replace(ESCAPED_WIKI_OPENING, "[[")
            .replace(ESCAPED_CARET_GROUP, (_match, group: string) =>
              "[" + group.replace(/^([^_\\]*)\\_([^_\\]*)$/, "$1_$2") + "]");
          return state.stack.includes("blockquote") && parent?.children[0] === node
            ? linked.replace(ESCAPED_CALLOUT, "[!")
            : linked;
        },
      },
    };
  });
}

/** Milkdown reads only the language of a code fence and drops the title after it */
export const codeBlockWithMeta = codeBlockSchema.extendSchema((previous) => (ctx) => {
  const schema = previous(ctx);
  return {
    ...schema,
    attrs: { ...schema.attrs, meta: { default: "", validate: "string" } },
    parseDOM: schema.parseDOM?.map((rule) => ({
      ...rule,
      getAttrs: (dom: HTMLElement) => ({ ...rule.getAttrs?.(dom), meta: dom.dataset.meta ?? "" }),
    })),
    toDOM: (node) => [
      "pre",
      {
        ...(node.attrs.language ? { "data-language": node.attrs.language } : {}),
        ...(node.attrs.meta ? { "data-meta": node.attrs.meta } : {}),
      },
      ["code", 0],
    ],
    parseMarkdown: {
      ...schema.parseMarkdown,
      runner: (state, node, type) => {
        state.openNode(type, { language: node.lang ?? "", meta: node.meta ?? "" });
        if (typeof node.value === "string" && node.value) state.addText(node.value);
        state.closeNode();
      },
    },
    toMarkdown: {
      ...schema.toMarkdown,
      runner: (state, node) => {
        state.addNode("code", undefined, node.textContent, {
          lang: node.attrs.language,
          meta: node.attrs.meta || null,
        });
      },
    },
  };
});
