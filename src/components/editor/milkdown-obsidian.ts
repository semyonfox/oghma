import type { Ctx } from "@milkdown/kit/ctx";
import { remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { codeBlockSchema } from "@milkdown/kit/preset/commonmark";

// remark escapes these because plain Markdown gives them no meaning, which
// breaks them in Obsidian. a complete link keeps its target exactly as typed
const ESCAPED_WIKI_LINK = /\\\[\\\[((?:\\[^[\]\n]|[^\\[\]\n])+)\]\]/g;
// a target holding markup, like [[__init__]], is split over several text nodes
const ESCAPED_WIKI_OPENING = /\\\[\\\[/g;
const ESCAPED_CALLOUT = /^\\\[!(?=[\w-]+\])/;
// a pipe is only ever escaped in a table cell, where Obsidian needs it too
const ESCAPE = /\\([!-/:-@[-`{}~])/g;

export function keepObsidianSyntax(ctx: Ctx) {
  ctx.update(remarkStringifyOptionsCtx, (options) => {
    const writeText = options.handlers?.text;
    if (!writeText) return options;
    return {
      ...options,
      handlers: {
        ...options.handlers,
        text: (node, parent, state, info) => {
          const text = writeText(node, parent, state, info);
          // an unescaped bracket inside a link's label would end the link early
          if (state.stack.includes("label")) return text;
          const linked = text
            .replace(ESCAPED_WIKI_LINK, (_match, target: string) => `[[${target.replace(ESCAPE, "$1")}]]`)
            .replace(ESCAPED_WIKI_OPENING, "[[");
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
