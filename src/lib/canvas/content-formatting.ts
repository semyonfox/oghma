import { fromHtml } from "hast-util-from-html";
import type { Element, RootContent } from "hast";
import type { AssignmentFeedback, CanvasFeedbackSubmission } from "./assignment-feedback";

export function assignmentFeedback(item: CanvasFeedbackSubmission): AssignmentFeedback {
  const comments = (item.submission_comments ?? [])
    .filter(c => c.comment && (item.user_id === undefined || c.author_id === undefined || String(c.author_id) !== String(item.user_id)))
    .map(c => ({ author_name: stripHtmlToText(c.author_name), comment: stripHtmlToText(c.comment), created_at: c.created_at ?? null }));
  const rubric = item.rubric_assessment && item.posted_at !== null
    ? Object.entries(item.rubric_assessment).map(([id, assessment]) => {
      const criterion = item.assignment?.rubric?.find(c => c.id === id);
      return {
        id, description: stripHtmlToText(criterion?.description) || id,
        points: assessment.points ?? null, possible: criterion?.points ?? null,
        comment: stripHtmlToText(assessment.comments),
      };
    }) : null;
  return { comments, rubric };
}

/**
 * Shared Canvas content naming and text-formatting utilities.
 */

interface CanvasTermName {
  name?: string | null;
}

export function cleanCourseName(
  courseCode?: string | null,
  courseName?: string | null,
  term?: CanvasTermName | null,
) {
  // extract year prefix from course code: "2526-CT2109" → year="2526", code="CT2109"
  const codeMatch = courseCode?.match(/^(\d{4})-?(.*)/);
  const cleanCode = codeMatch?.[2] || courseCode || '';
  let academicYear = codeMatch?.[1] || null;

  // fall back to enrollment term for year (e.g. "2025/2026" → "2526")
  if (!academicYear && term?.name) {
    const fullYears = term.name.match(/(\d{4})\D+(\d{4})/);
    if (fullYears) {
      academicYear = fullYears[1].slice(2) + fullYears[2].slice(2);
    } else {
      const shortYears = term.name.match(/(\d{4})\D+(\d{2})\b/);
      if (shortYears) academicYear = shortYears[1].slice(2) + shortYears[2];
    }
  }

  // strip duplicate code/prefix from course name
  let cleanName = courseName ?? '';
  if (courseCode && cleanName.startsWith(courseCode)) {
    cleanName = cleanName.slice(courseCode.length).trim();
  }
  if (cleanCode && cleanName.startsWith(cleanCode)) {
    cleanName = cleanName.slice(cleanCode.length).trim();
  }
  cleanName = cleanName.replace(/^[-—–:\s]+/, '').trim();

  // slugify: "Software Engineering 1" → "Software-Engineering-1"
  const slugged = cleanName
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');

  const title = cleanCode && slugged
    ? `${cleanCode}-${slugged}`
    : cleanCode || slugged || 'Untitled-Course';

  return { title, academicYear };
}

export function stripHtmlToText(html?: string | null) {
  if (!html) return '';
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<h[1-6][^>]*>/gi, '## ')
    .replace(/<[^>]+>/g, '')
    // one pass, so "&amp;lt;" stays the literal text "&lt;"
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, decodeEntity)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Canvas's editor emits typographic named entities and numeric references
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d',
  ndash: '\u2013', mdash: '\u2014', hellip: '\u2026',
};

function decodeEntity(entity: string, name: string) {
  if (!name.startsWith('#')) return NAMED_ENTITIES[name] ?? entity;
  const code = name[1] === 'x' || name[1] === 'X'
    ? Number.parseInt(name.slice(2), 16)
    : Number.parseInt(name.slice(1), 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
}

export function escapeMarkdownText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/[\\`*_[\]$]/g, "\\$&")
    .replace(/(^|\n)(\s*)([-+#>])(?=\s)/g, "$1$2\\$3")
    .replace(/(^|\n)(\s*\d+)([.)])(?=\s)/g, "$1$2\\$3");
}

function safeMarkdownLink(value: unknown, baseUrl?: string): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  if (/^#[^\s<>]*$/.test(value)) return value;
  try {
    const base = baseUrl?.endsWith("/api/v1") ? new URL("/", baseUrl) : baseUrl;
    const url = new URL(value, base);
    if (!["http:", "https:", "mailto:"].includes(url.protocol)) return null;
    return url.href.replace(/[<>\s\\]/g, encodeURIComponent);
  } catch {
    return null;
  }
}

function htmlText(node: RootContent): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return "";
  return node.tagName === "br" ? "\n" : node.children.map(htmlText).join("");
}

function elements(node: Element): Element[] {
  return node.children.filter((child) => child.type === "element");
}

function block(text: string): string {
  return text.trim() ? `\n\n${text.trim()}\n\n` : "";
}

function joinMarkdown(parts: string[]): string {
  let markdown = "";
  for (const part of parts) {
    if (part.startsWith("\n\n")) markdown = markdown.trimEnd() + part;
    else markdown += markdown.endsWith("\n\n") ? part.trimStart() : part;
  }
  return markdown;
}

function codeDelimiter(text: string, minimum: number): string {
  let length = minimum;
  for (const [run] of text.matchAll(/`+/g)) length = Math.max(length, run.length + 1);
  return "`".repeat(length);
}

function renderTable(table: Element, render: (node: RootContent) => string): string {
  const rows = elements(table).flatMap((element) => element.tagName === "tr" ? [element] : elements(element))
    .filter((element) => element.tagName === "tr")
    .map((row) => elements(row).filter(({ tagName }) => tagName === "th" || tagName === "td"));
  const columnCount = rows.reduce((width, row) => Math.max(width, row.length), 0);
  if (!columnCount) return "";
  const headers = rows[0].some(({ tagName }) => tagName === "th") ? rows.shift() ?? [] : [];
  const columns = Array.from({ length: columnCount }, (_, index) => index);
  const markdownRow = (cells: Element[]) => `| ${columns.map((index) => {
    const cell = cells[index];
    return cell ? joinMarkdown(cell.children.map(render)).trim().replace(/\s*\n+\s*/g, " ").replace(/\|/g, "\\|") : "";
  }).join(" | ")} |`;
  const caption = elements(table).find(({ tagName }) => tagName === "caption");
  return block([
    ...(caption ? [joinMarkdown(caption.children.map(render)).trim(), ""] : []),
    markdownRow(headers),
    `| ${columns.map(() => "---").join(" | ")} |`,
    ...rows.map(markdownRow),
  ].join("\n"));
}

function renderList(list: Element, render: (node: RootContent) => string): string {
  const items = elements(list).filter(({ tagName }) => tagName === "li");
  const start = typeof list.properties.start === "number" ? list.properties.start : 1;
  return block(items.map((item, index) => {
    const marker = list.tagName === "ol" ? `${start + index}. ` : "- ";
    const indent = " ".repeat(marker.length);
    const lines = joinMarkdown(item.children.map(render)).trim().split("\n");
    return marker + lines.map((line, lineIndex) => line && lineIndex > 0 ? indent + line : line).join("\n");
  }).join("\n"));
}

const OMIT_HTML = new Set(["script", "style", "iframe", "object", "embed", "template", "svg"]);
const BLOCK_HTML = new Set(["p", "div", "section", "article", "main", "figure", "figcaption", "header", "footer"]);

export function canvasHtmlToMarkdown(html: string, baseUrl?: string): string {
  const tree = fromHtml(html, { fragment: true });

  const render = (node: RootContent): string => {
    if (node.type === "text") return escapeMarkdownText(node.value.replace(/\s+/g, " "));
    if (node.type !== "element" || OMIT_HTML.has(node.tagName)) return "";
    const { tagName, properties } = node;
    const latex = properties.dataEquationContent ?? properties.dataLatex;
    if (typeof latex === "string" && latex.trim()) {
      const equation = latex.trim().replace(/\$/g, "\\$");
      return properties.display === "block" || equation.includes("\n")
        ? block(`$$\n${equation}\n$$`)
        : `$${equation}$`;
    }
    if (tagName === "pre") {
      const codeNode = elements(node).find((child) => child.tagName === "code");
      const code = htmlText(codeNode ?? node).replace(/\r\n?/g, "\n").replace(/\n$/, "");
      const classes = codeNode?.properties.className ?? properties.className;
      const language = Array.isArray(classes) ? classes
        .filter((name) => typeof name === "string")
        .map((name) => /^language-([a-z0-9_+-]+)$/i.exec(name)?.[1])
        .find(Boolean) ?? "" : "";
      const fence = codeDelimiter(code, 3);
      return block(`${fence}${language}\n${code}\n${fence}`);
    }
    if (tagName === "ul" || tagName === "ol") return renderList(node, render);
    if (tagName === "table") return renderTable(node, render);
    if (tagName === "code") {
      const code = htmlText(node).replace(/\s*\n\s*/g, " ");
      if (!code.trim()) return code;
      const fence = codeDelimiter(code, 1);
      const padding = /^[ `]|[ `]$/.test(code) ? " " : "";
      return fence + padding + code + padding + fence;
    }
    if (tagName === "br") return "  \n";
    if (tagName === "hr") return block("---");

    const children = joinMarkdown(node.children.map(render));
    const trimmed = children.trim();
    if (/^h[1-6]$/.test(tagName)) {
      return trimmed ? block(`${"#".repeat(Number(tagName[1]))} ${trimmed.replace(/\s*\n\s*/g, " ")}`) : "";
    }
    if (BLOCK_HTML.has(tagName)) return block(children);
    if (tagName === "blockquote") return block(trimmed.split("\n").map((line) => `> ${line}`.trimEnd()).join("\n"));
    if (tagName === "a" || tagName === "img") {
      const url = safeMarkdownLink(tagName === "a" ? properties.href : properties.src, baseUrl);
      const label = tagName === "a" ? trimmed :
        typeof properties.alt === "string" ? escapeMarkdownText(properties.alt) : "";
      return url && label ? `[${label}](<${url}>)` : label;
    }
    const emphasis = tagName === "strong" || tagName === "b" ? "**"
      : tagName === "em" || tagName === "i" ? "*"
        : tagName === "del" || tagName === "s" ? "~~" : "";
    return emphasis && trimmed ? children.replace(trimmed, `${emphasis}${trimmed}${emphasis}`) : children;
  };

  // HTML often has indentation between blocks. Collapse those gaps outside
  // verbatim nodes by joining adjacent block boundaries during traversal.
  return joinMarkdown(tree.children.map(render)).trim();
}
