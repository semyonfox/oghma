import { Marked } from "marked";
import { fromHtml } from "hast-util-from-html";
import type { RootContent } from "hast";

function escapeText(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const markdown = new Marked({
  breaks: true,
  renderer: {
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
  const html = markdown.parse(content, { async: false });
  const formatted = fromHtml(html, { fragment: true }).children.map(render).join("");
  const visibleText = formatted.replace(/<[^>]*>/g, "").trim();
  return visibleText ? formatted : "";
}
