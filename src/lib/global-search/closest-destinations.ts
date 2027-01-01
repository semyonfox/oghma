import { embedShortTexts } from "@/lib/rag/embeddings";
import logger from "@/lib/logger";
import { DESTINATIONS } from "./destinations";

export interface ClosestDestination {
  id: string;
  /** False for a page that is only the nearest thing we have, not a real match. */
  match: boolean;
}

// real phrases land under 0.57 and gibberish starts at 0.63
const MAX_MATCH_DISTANCE = 0.6;

let pageVectors: Promise<number[][]> | undefined;

function loadPageVectors(): Promise<number[][]> {
  pageVectors ??= embedShortTexts(
    DESTINATIONS.map(({ title, subtitle, keywords }) => `${title}. ${subtitle}. ${keywords}`),
  ).catch((error: unknown) => {
    pageVectors = undefined;
    throw error;
  });
  return pageVectors;
}

function cosineDistance(a: number[], b: number[]): number {
  let dot = 0;
  let sizeA = 0;
  let sizeB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    sizeA += a[i] ** 2;
    sizeB += b[i] ** 2;
  }
  return 1 - dot / Math.sqrt(sizeA * sizeB);
}

export async function closestDestinations(
  queryVector: Promise<number[] | null>,
): Promise<ClosestDestination[] | null> {
  try {
    const [query, pages] = await Promise.all([queryVector, loadPageVectors()]);
    if (!query) return null;
    return DESTINATIONS.map(({ id }, index) => ({ id, distance: cosineDistance(query, pages[index]) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 3)
      .map(({ id, distance }) => ({ id, match: distance <= MAX_MATCH_DISTANCE }));
  } catch (error) {
    logger.warn("global semantic page search failed", { error });
    return null;
  }
}
