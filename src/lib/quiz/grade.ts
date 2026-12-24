import type { QuestionType, QuizOption } from "./types";

// U+0338 is the stroke that is left of "≠" and "∉" once they are decomposed
const COMBINING_MARKS_REGEX = /[^\P{M}\u0338]/gu;
// one form for symbols people type in more than one way
const SPELLINGS: ReadonlyArray<readonly [RegExp, string]> = [
  [/[\u2010-\u2015\u2212]/g, "-"],
  [/[×∗]/g, "*"],
  [/(?<=\p{N}\s*)[·•∙⋅](?=\s*[\p{N}(-])/gu, "*"],
  [/÷/g, "/"],
  [/[-=]>|⇒/g, "→"],
  [/!=/g, "=\u0338"],
  [/<=/g, "≤"],
  [/>=/g, "≥"],
  // the brackets of a tag like <div> aren't comparisons
  [/<\/?(\p{L}[\p{L}\p{N}-]*)\s*\/?>/gu, " $1 "],
];
// a hyphen in "well-known" or "covid-19" is punctuation, a sign in "-5" is not.
// "*", "/" and "^" only count between numbers and single letter variables
const SIGN = String.raw`(?<![\p{L}\p{N})])-(?=[\p{N}\p{Sm}.(]|\p{L}(?!\p{L}))|(?<![\p{L}\p{N})]\s*)-(?=\s+(?:[\p{N}.(]|\p{L}(?!\s*\p{L})))`;
const OPERATOR = String.raw`(?<=(?:[\p{N})]|(?<!\p{L})\p{L})\s*)[*/^](?=\s*(?:[\p{N}(-]|\p{L}(?!\p{L})))`;
const INCIDENTAL_REGEX = new RegExp(
  String.raw`(?!${SIGN}|${OPERATOR})[^\p{L}\p{N}\p{Sm}\s#\u0338]|\|`,
  "gu",
);
const SPACED_OPERATOR_REGEX = /\s*([\p{Sm}\u0338*/^])\s*/gu;
const SPACE_AFTER_SIGN_REGEX = /-\s+/g;
const WHITESPACE_REGEX = /\s+/g;
// between letters a dot is a product in "m·a" and only a gap in "N·m"
const DOT_REGEX = /[·•∙⋅]/g;
const ALTERNATIVE_DELIMITER_REGEX = /\s*(?:\||;)\s*/u;

/**
 * Normalize free-text quiz answers before comparing them.
 *
 * Fill-in answers are short recall prompts, so grading should not depend on
 * casing, accent marks, punctuation, or incidental whitespace. Symbols that
 * change the meaning, such as a minus sign or a comparison, still count.
 */
export function normalizeFillAnswer(answer: string): string {
  const folded = answer
    .normalize("NFKD")
    .replace(COMBINING_MARKS_REGEX, "")
    .toLocaleLowerCase("en");
  return SPELLINGS.reduce((text, [form, symbol]) => text.replace(form, symbol), folded)
    .replace(INCIDENTAL_REGEX, " ")
    .replace(SPACED_OPERATOR_REGEX, "$1")
    .replace(SPACE_AFTER_SIGN_REGEX, "-")
    .replace(WHITESPACE_REGEX, " ")
    .trim();
}

function readings(answer: string): string[] {
  return [answer, answer.replace(DOT_REGEX, "*")].map(normalizeFillAnswer);
}

export function acceptedFillAnswers(correctAnswer: string | string[]): string[] {
  const candidates = Array.isArray(correctAnswer)
    ? correctAnswer
    : correctAnswer.split(ALTERNATIVE_DELIMITER_REGEX);

  const normalized = candidates
    .flatMap(readings)
    .filter((candidate) => candidate.length > 0);

  return Array.from(new Set(normalized));
}

export function isFillAnswerCorrect(
  userAnswer: string,
  correctAnswer: string | string[],
): boolean {
  const accepted = acceptedFillAnswers(correctAnswer);
  return readings(userAnswer).some((reading) => accepted.includes(reading));
}

export interface GradableQuestion {
  question_type: QuestionType;
  options: QuizOption[] | null;
  correct_answer: string;
}

/**
 * Choice questions without usable options fall back to typed answers, so the
 * client renders an input for them and grades them the same way.
 */
export function answersByTyping(question: GradableQuestion): boolean {
  return question.question_type === "fill_in" || !question.options?.length;
}

/**
 * Shared by the question card and the answer route so the feedback a student
 * sees always matches the rating that gets scheduled. Choice answers are graded
 * by the chosen option's flag rather than by comparing against correct_answer,
 * which older generated questions did not always keep in sync with the options.
 */
export function gradeAnswer(
  question: GradableQuestion,
  userAnswer: string,
): boolean {
  if (answersByTyping(question)) {
    return isFillAnswerCorrect(userAnswer, question.correct_answer);
  }

  const chosen = question.options?.find(
    (option) => option.text.trim() === userAnswer.trim(),
  );
  return chosen?.is_correct ?? false;
}
