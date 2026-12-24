// a note's YAML frontmatter is the only place tags live, as in Obsidian.
// Milkdown and the preview don't understand frontmatter, so both get the body
// alone and the editor puts the frontmatter back when it saves

// the blank lines after it count as part of it, so they come back as written
const FRONTMATTER = /^---\r?\n(?:([\s\S]*?)\r?\n)?(---[ \t]*(?:(?:\r?\n)+|$))/;
const TAG_KEY = /^tags?[ \t]*:[ \t]*(.*)$/i;
const LIST_ITEM = /^[ \t]+-[ \t]*(.*)$|^-[ \t]+(.*)$/;
// a quoted key can hold anything, a plain one only a colon with no space after it
const YAML_KEY = /^(?:"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|(?:[^\s#"'-]|-(?=\S))(?:[^:]|:(?!\s|$))*)\s*:(?:\s|$)/;
// indented values, comments, list items and the end of a multi-line list
const YAML_REST = /^(?:\s|#|-(?:\s|$)|[\]}]|$)/;
const FLOW_ITEM = /\s*("(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,]*)\s*(?:,|$)/g;

// a rule at the top of a note followed by another one is text, not frontmatter
function isYaml(inner: string): boolean {
  const lines = inner.split(/\r?\n/);
  const first = lines.map((line) => line.trim()).find((line) => line && !line.startsWith("#"));
  return first !== undefined && YAML_KEY.test(first) &&
    lines.every((line) => YAML_KEY.test(line) || YAML_REST.test(line));
}

export function splitFrontmatter(markdown: string): { frontmatter: string; body: string } {
  const match = markdown.match(FRONTMATTER);
  if (!match || (match[1]?.trim() && !isYaml(match[1]))) return { frontmatter: "", body: markdown };
  return { frontmatter: match[0], body: markdown.slice(match[0].length) };
}

export function joinFrontmatter(frontmatter: string, body: string): string {
  if (!frontmatter || !body || frontmatter.endsWith("\n")) return frontmatter + body;
  return `${frontmatter}\n\n${body}`;
}

// the inverse of yamlTag, or a quote or backslash gains an escape on every save
function unquote(value: string): string {
  if (/^".*"$/.test(value)) {
    try {
      const parsed: unknown = JSON.parse(value);
      return typeof parsed === "string" ? parsed : value.slice(1, -1);
    } catch {
      return value.slice(1, -1);
    }
  }
  if (/^'.*'$/.test(value)) return value.slice(1, -1).replaceAll("''", "'");
  return value;
}

function cleanTag(raw: string): string {
  return unquote(raw.trim()).trim().replace(/^#/, "");
}

/** where the tags key sits in the frontmatter's lines, and what it holds */
function findTags(lines: readonly string[]) {
  const start = lines.findIndex((line) => TAG_KEY.test(line));
  if (start === -1) return null;
  const inline = lines[start].match(TAG_KEY)?.[1]?.trim() ?? "";
  let end = start + 1;
  const values: string[] = [];
  if (inline) {
    for (const [, item] of inline.replace(/^\[|\]$/g, "").matchAll(FLOW_ITEM)) values.push(item);
  } else {
    for (; end < lines.length; end += 1) {
      const item = lines[end].match(LIST_ITEM);
      if (!item) break;
      values.push(item[1] ?? item[2] ?? "");
    }
  }
  const tags = [...new Set(values.map(cleanTag).filter(Boolean))];
  return { start, end, tags };
}

function frontmatterLines(frontmatter: string): string[] {
  const inner = frontmatter.match(FRONTMATTER)?.[1];
  return inner ? inner.split(/\r?\n/) : [];
}

export function readTags(markdown?: string | null): string[] {
  if (!markdown) return [];
  return findTags(frontmatterLines(splitFrontmatter(markdown).frontmatter))?.tags ?? [];
}

// YAML needs quotes around anything beyond plain word characters
const yamlTag = (tag: string) => (/^[\p{L}\p{N}_/-]+$/u.test(tag) ? tag : JSON.stringify(tag));

function setTags(markdown: string, tags: readonly string[]): string {
  const { frontmatter, body } = splitFrontmatter(markdown);
  const lines = frontmatterLines(frontmatter);
  const found = findTags(lines);
  const block = tags.length ? ["tags:", ...tags.map((tag) => `  - ${yamlTag(tag)}`)] : [];
  const next = found
    ? [...lines.slice(0, found.start), ...block, ...lines.slice(found.end)]
    : [...lines, ...block];
  if (next.length === 0) return body;
  const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
  const close = frontmatter.match(FRONTMATTER)?.[2] ?? `---${eol}${body && eol}`;
  return joinFrontmatter(["---", ...next, close].join(eol), body);
}

export function addTag(markdown: string, tag: string): string {
  const tags = readTags(markdown);
  return tags.includes(tag) ? markdown : setTags(markdown, [...tags, tag]);
}

export function removeTag(markdown: string, tag: string): string {
  const tags = readTags(markdown);
  return tags.includes(tag) ? setTags(markdown, tags.filter((existing) => existing !== tag)) : markdown;
}
