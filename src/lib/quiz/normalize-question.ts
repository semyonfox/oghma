import { isRecord } from "@/lib/utils/is-record";
import type { QuizOption } from "./types";

// Marker page-rank artifacts are present in both stored questions and source chunks.
const MARKER_ARTIFACT_RE = /^\s*\{\d+\}-+\s*$/gm;

export function stripQuizArtifacts(text: string): string {
  return text.replace(MARKER_ARTIFACT_RE, "").replace(/\n{3,}/g, "\n\n").trim();
}

function parseBoolLike(value: unknown): boolean | null {
  const word = parseOptionText(value)?.trim().toLowerCase() ?? "";
  if (["true", "1", "yes", "y", "on"].includes(word)) return true;
  if (["false", "0", "no", "n", "off"].includes(word)) return false;
  return null;
}

function parseOptionText(value: unknown): string | null {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? String(value)
    : null;
}

function parseOptionsJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isTrueFalse(options: QuizOption[]): boolean {
  return (
    options.length === 2 &&
    options.some((o) => o.text === "True") &&
    options.some((o) => o.text === "False")
  );
}

export function shuffled<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function readQuizOptions(value: unknown): QuizOption[] | null {
  let source = typeof value === "string" ? parseOptionsJson(value) : value;
  if (isRecord(source) && ("options" in source || "Options" in source)) {
    source = source.options ?? source.Options;
  }
  if (!Array.isArray(source)) return null;

  const options = source.flatMap((option: unknown): QuizOption[] => {
    if (!isRecord(option)) return [];
    const text = parseOptionText(option.text);
    const isCorrect = parseBoolLike(option.is_correct ?? option.correct ?? option.isCorrect);
    return text === null || isCorrect === null
      ? []
      : [{ text: stripQuizArtifacts(text), is_correct: isCorrect }];
  });
  return options.length ? options : null;
}

export function normalizeQuizOptions(value: unknown): QuizOption[] | null {
  const options = readQuizOptions(value);
  if (!options) return null;
  const labels = new Set(options.map((option) => option.text));
  if (labels.has("") || labels.size !== options.length) return null;
  return isTrueFalse(options) ? options : shuffled(options);
}

function cleanText(value: unknown): string {
  return stripQuizArtifacts(parseOptionText(value) ?? "");
}

interface StoredText { options?: unknown; question_text?: unknown; correct_answer?: unknown; explanation?: unknown }
type Normalized<T> = Omit<T, keyof StoredText>
  & { options: QuizOption[] | null; question_text: string; correct_answer: string; explanation: string };

export function normalizeQuizQuestion<T extends StoredText>(question: T | null): Normalized<T> | null {
  return question && {
    ...question,
    question_text: cleanText(question.question_text),
    correct_answer: cleanText(question.correct_answer),
    explanation: cleanText(question.explanation),
    options: normalizeQuizOptions(question.options),
  };
}
