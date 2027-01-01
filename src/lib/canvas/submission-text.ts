import { Marked, Tokenizer, type Tokens } from "marked";
import { fromHtml } from "hast-util-from-html";
import type { RootContent } from "hast";

function escapeText(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

// marked drops a line like "[1]: https://..." from the page. that is right when
// something links to it, but otherwise it may be the writer's source list
const usedLinks = new WeakSet<object>();
const unusedLines = new WeakSet<Tokens.Def>();

const markdown = new Marked({
  breaks: true,
  tokenizer: {
    reflink(src, links) {
      const watched = new Proxy(links, {
        get(all, label: string) {
          if (all[label]) usedLinks.add(all[label]);
          return all[label];
        },
      });
      return Tokenizer.prototype.reflink.call(this, src, watched);
    },
  },
  renderer: {
    def: (line) => (unusedLines.has(line) ? `<p>${escapeText(line.raw.trim())}</p>` : ""),
    html: ({ text }) => escapeText(text),
    checkbox: ({ checked }) => (checked ? "[x] " : "[ ] "),
  },
});

const allowed = new Set([
  "p",
  "strong",
  "em",
  "del",
  "blockquote",
  "pre",
  "code",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
]);

// rebuild a small subset of Canvas HTML, keeping internal references and media as labels
function render(node: RootContent): string {
  if (node.type === "text") return escapeText(node.value);
  if (node.type !== "element") return "";
  const { tagName, properties } = node;
  if (tagName === "br" || tagName === "hr") return `<${tagName}>`;
  if (tagName === "img") return typeof properties.alt === "string" ? escapeText(properties.alt) : "";
  const text = node.children.map(render).join("");
  if (tagName === "a" && typeof properties.href === "string") {
    const href = properties.href;
    if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) return text;
    const url = new URL(href);
    if (url.username || url.password || url.pathname.startsWith("/notes/")) return text;
    return `<a href="${escapeText(url.href).replaceAll('"', "&quot;")}">${text}</a>`;
  }
  if (!allowed.has(tagName)) return text;
  const start =
    tagName === "ol" && typeof properties.start === "number" ? ` start="${properties.start}"` : "";
  return `<${tagName}${start}>${text}</${tagName}>`;
}

export function submissionHtml(content: string, format?: "markdown") {
  if (format !== "markdown") return `<p>${escapeText(content).replace(/\r\n?|\n/g, "<br>")}</p>`;
  const tokens = markdown.lexer(content);
  markdown.walkTokens(tokens, (token) => {
    if (token.type !== "def") return;
    const line = token as Tokens.Def;
    // links go to the first line with a label, so a repeat of it is unused.
    // "[//]: # (note)" points nowhere and is how people hide a comment
    const used = usedLinks.delete(tokens.links[line.tag]);
    if (!used && line.href && line.href !== "#") unusedLines.add(line);
  });
  const html = markdown.parser(tokens);
  const formatted = fromHtml(html, { fragment: true }).children.map(render).join("");
  const visibleText = formatted.replace(/<[^>]*>/g, "").trim();
  return visibleText ? formatted : "";
}
