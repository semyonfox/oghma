import { z } from "zod";

export const briefSchema = z.object({
  summary: z.string().trim().min(1).max(500),
  points: z.array(z.object({
    text: z.string().trim().min(1).max(320),
    page: z.int(),
    quote: z.string().max(240),
  })).max(8),
});

export const explanationSchema = briefSchema.extend({
  pagesRead: z.array(z.int().positive()).min(1),
  totalPages: z.int().positive(),
  partialPage: z.int().positive().nullable(),
});

export type Explanation = z.infer<typeof explanationSchema>;
export type SourcePage = { num: number; text: string };

export function normaliseWhitespace(text: string) {
  return text.replace(/\s+/gu, " ").trim();
}

export function verifyBrief(brief: z.infer<typeof briefSchema>, pages: SourcePage[]) {
  const sources = pages.map(({ num, text }) => ({ num, text: normaliseWhitespace(text) }));
  const points = brief.points.flatMap(({ page, text, quote }) => {
    const exact = normaliseWhitespace(quote);
    if (!exact) return [];
    const matches = sources.filter(source => source.text.includes(exact));
    const source = matches.find(match => match.num === page) ?? matches[0];
    return source ? [{ page: source.num, text, quote: exact }] : [];
  });
  return { summary: brief.summary, points };
}
