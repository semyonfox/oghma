import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import { VFile } from "vfile";
import { z } from "zod";
import { markdownSanitizeSchema } from "@/lib/markdown/sanitize-schema";
import { sanitizePostgresText } from "@/lib/text-sanitize";

export const ANKI_MODEL_ID = 1796300000323;
export const ANKI_FIELD_SEPARATOR = "\x1f";
export const MAX_ANKI_CARD_FIELD_BYTES = 192 * 1024;

const text = z.string().max(48_000).transform(sanitizePostgresText);
const quizFields = z.object({
  question_type: z.enum(["basic", "mcq", "true_false", "fill_in"]),
  bloom_level: z.literal([1, 2, 3, 4]),
  question_text: text,
  correct_answer: text,
  explanation: text,
  options: z.array(z.object({ text, is_correct: z.boolean() })).max(32).nullable(),
});
export type AnkiQuizFields = z.infer<typeof quizFields>;

type Root = Parameters<ReturnType<typeof rehypeSanitize>>[0];
const parseHtml = rehypeRaw({ tagfilter: false });
const safeHtml = rehypeSanitize({
  ...markdownSanitizeSchema,
  strip: [...(markdownSanitizeSchema.strip ?? []), "script", "style", "iframe", "object", "audio", "video"],
});
const block = /^(address|blockquote|div|h[1-6]|li|ol|p|pre|section|table|tr|ul)$/;

function plainText(nodes: Root["children"]): string {
  const parts: string[] = [];
  const append = (node: Root["children"][number]) => {
    if (node.type === "text") parts.push(node.value);
    if (node.type !== "element") return;
    if (node.tagName === "br" || block.test(node.tagName)) parts.push("\n");
    if (node.tagName === "img" && typeof node.properties.alt === "string") {
      parts.push(node.properties.alt);
    }
    node.children.forEach(append);
    if (node.tagName === "td" || node.tagName === "th") parts.push(" ");
    if (block.test(node.tagName)) parts.push("\n");
  };
  nodes.forEach(append);
  return parts.join("").replace(/\[sound:[^\]\n]+\]/gi, "").replace(/\n{3,}/g, "\n\n").trim();
}

function fromHtml(html: string): string {
  const tree = parseHtml({ type: "root", children: [{ type: "raw", value: html }] }, new VFile());
  return sanitizePostgresText(plainText(safeHtml(tree).children));
}

function toHtml(markdown: string): string {
  return markdown
    .replace(/\[sound:[^\]\n]+\]/gi, "")
    .replace(/!\[([^\]\n]*)\]\([^\n]*?\)/g, "$1")
    .replace(/[\x00\x1f]/g, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replace(/\r?\n/g, "<br>");
}

export function ankiTags(tags: readonly string[]): string[] {
  return [...new Set(tags
    .map((tag) => tag.trim().replace(/\s+/gu, "_").replace(/[\x00-\x1f\x7f]/g, "").slice(0, 200))
    .filter(Boolean))].slice(0, 128);
}

function shownFields(card: AnkiQuizFields): [string, string, string] {
  const choices = card.options?.map((option) => `<li>${toHtml(option.text)}</li>`).join("");
  const correct = card.options?.filter((option) => option.is_correct).map((option) => option.text);
  const front = toHtml(card.question_text) + (choices ? `<ol>${choices}</ol>` : "");
  return [front, toHtml(correct?.length ? correct.join("\n") : card.correct_answer), toHtml(card.explanation)];
}

export function exportAnkiFields(card: AnkiQuizFields): string {
  const { question_type, bloom_level, question_text, correct_answer, explanation, options } = card;
  const data = Buffer.from(JSON.stringify({
    question_type, bloom_level, question_text, correct_answer, explanation, options,
  })).toString("base64");
  return [...shownFields(card), data].join(ANKI_FIELD_SEPARATOR);
}

function parseOghmaFields(fields: string[]): AnkiQuizFields | null {
  const data = fields[3];
  if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  try {
    const raw: unknown = JSON.parse(Buffer.from(data, "base64").toString("utf8"));
    const card = quizFields.safeParse(raw);
    // honour edits made to the visible Anki fields
    return card.success && shownFields(card.data).every((field, i) => field === fields[i])
      ? card.data
      : null;
  } catch {
    return null;
  }
}

function clozeFields(template: string, target: number): [string, string] | null {
  const tokens = /\{\{c(,*\d[\d,]*)::|::|\}\}/gi;
  const stack: { active: boolean; answer: string[]; hint: string[]; inHint: boolean }[] = [];
  const front: string[] = [];
  const answers: string[] = [];
  const append = (part: string) => {
    const current = stack.at(-1);
    if (!current) front.push(part);
    else (current.inHint ? current.hint : current.answer).push(part);
  };
  let offset = 0;
  for (const token of template.matchAll(tokens)) {
    append(template.slice(offset, token.index));
    offset = token.index + token[0].length;
    if (token[1]) {
      if (stack.length === 16) return null;
      const cards = token[1].split(",").map(Number);
      stack.push({ active: cards.includes(target), answer: [], hint: [], inHint: false });
    } else if (token[0] === "}}" && stack.length) {
      const current = stack.pop();
      if (!current) return null;
      const answer = current.answer.join("");
      if (current.active) {
        answers.push(answer);
        append(`[${current.hint.join("") || "…"}]`);
      } else {
        append(answer);
      }
    } else if (token[0] === "::" && stack.length) {
      const current = stack[stack.length - 1];
      if (current.inHint) append("::");
      current.inHint = true;
    } else {
      append(token[0]);
    }
  }
  if (stack.length || !answers.length) return null;
  append(template.slice(offset));
  return [front.join(""), answers.join("<br>")];
}

export function importAnkiFields(
  raw: string,
  kind: "basic" | "cloze" | "oghma",
  ordinal: number,
): AnkiQuizFields | null {
  const fields = raw.split(ANKI_FIELD_SEPARATOR);
  if (kind === "oghma" && ordinal === 0) {
    const native = parseOghmaFields(fields);
    if (native) return native;
  }

  let [front = "", back = "", explanation = ""] = fields;
  if (kind === "cloze") {
    const cloze = clozeFields(front, ordinal + 1);
    if (!cloze) return null;
    explanation = back;
    [front, back] = cloze;
  } else {
    if (ordinal > 1 || (kind === "basic" && fields.length > 3)) return null;
    if (kind === "basic") explanation = "";
    if (ordinal === 1) [front, back] = [back, front];
  }
  const question_text = fromHtml(front);
  const correct_answer = fromHtml(back);
  if (!question_text || !correct_answer || question_text.length > 5000 || correct_answer.length > 5000) return null;
  return {
    question_type: "basic",
    bloom_level: 1,
    question_text,
    correct_answer,
    explanation: fromHtml(explanation).slice(0, 5000),
    options: null,
  };
}
