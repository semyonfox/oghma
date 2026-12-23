import { MODULE_FILTER, type Paper, type Rules } from "./catalogue.ts";

export interface Filters {
  module?: string;
  year?: string;
  sitting?: string;
  period?: string;
  search?: string;
  collection?: string;
  sort?: string;
}

const YEAR_FILTER = /^\d{4}(?:[/_-]\d{4})?$/;

const CODE_FILTER = /^[A-Z0-9]+$/i;

const SORTS = ["module", "year", "-year", "sitting", "title"] as const;

type Sort = (typeof SORTS)[number];

export function filterPapers(
  papers: Paper[],
  filters: Filters,
  rules: Rules,
): Paper[] {
  // validate every filter up front so a typo fails even when nothing would match
  const modules =
    filters.module === undefined
      ? undefined
      : parseList(filters.module, "module", MODULE_FILTER, "CT213 or CT3*").map(
          (item) => item.toUpperCase(),
        );
  const years =
    filters.year === undefined
      ? undefined
      : parseList(
          filters.year,
          "year",
          YEAR_FILTER,
          "2023/2024 or 2023-2024",
        ).map((item) =>
          item.length === 4
            ? `${item}/${Number(item) + 1}`
            : item.replace(/[_-]/, "/"),
        );
  const sittings =
    filters.sitting === undefined
      ? undefined
      : parseList(filters.sitting, "sitting", CODE_FILTER, "1 or 1,2");
  const periods =
    filters.period === undefined
      ? undefined
      : parseList(filters.period, "period", CODE_FILTER, "2 or 2,5");

  let collection: string[] | undefined;
  if (filters.collection !== undefined) {
    const name = filters.collection.trim();
    const patterns = Object.hasOwn(rules.collections, name)
      ? rules.collections[name]
      : undefined;
    if (patterns === undefined) {
      const known = Object.keys(rules.collections);
      throw new Error(
        `Unknown collection "${name}"; ${known.length > 0 ? `known: ${known.join(", ")}` : "no collections are configured"}`,
      );
    }
    collection = patterns.map((pattern) => pattern.toUpperCase());
  }

  let search: string | undefined;
  if (filters.search !== undefined) {
    search = filters.search.trim().toLowerCase();
    if (search === "") {
      throw new Error("search filter is empty");
    }
  }

  let sort: Sort | undefined = "module";
  if (filters.sort !== undefined) {
    const requested = filters.sort.trim();
    sort = SORTS.find((option) => option === requested);
    if (sort === undefined) {
      throw new Error(
        `Unknown sort "${requested}"; use one of ${SORTS.join(", ")}`,
      );
    }
  }

  const selected = papers.filter(
    (paper) =>
      (modules === undefined ||
        modules.some((pattern) => moduleMatches(pattern, paper.moduleCode))) &&
      (collection === undefined ||
        collection.some((pattern) =>
          moduleMatches(pattern, paper.moduleCode),
        )) &&
      (years === undefined || years.includes(paper.academicYear)) &&
      (sittings === undefined || sittings.includes(paper.sitting)) &&
      (periods === undefined || periods.includes(paper.period)) &&
      (search === undefined ||
        paper.title.toLowerCase().includes(search) ||
        paper.filename.toLowerCase().includes(search)),
  );

  return sort === undefined ? selected : [...selected].sort(comparator(sort));
}

function comparator(sort: Sort): (a: Paper, b: Paper) => number {
  const text = (a: string, b: string): number =>
    a.localeCompare(b, "en", { numeric: true });
  const fallback = (a: Paper, b: Paper): number => text(a.filename, b.filename);

  switch (sort) {
    case "module":
      return (a, b) =>
        text(a.moduleCode, b.moduleCode) ||
        text(a.academicYear, b.academicYear) ||
        fallback(a, b);
    case "year":
      return (a, b) =>
        text(a.academicYear, b.academicYear) ||
        text(a.moduleCode, b.moduleCode) ||
        fallback(a, b);
    case "-year":
      return (a, b) =>
        text(b.academicYear, a.academicYear) ||
        text(a.moduleCode, b.moduleCode) ||
        fallback(a, b);
    case "sitting":
      return (a, b) => text(a.sitting, b.sitting) || fallback(a, b);
    case "title":
      return (a, b) => text(a.title, b.title) || fallback(a, b);
  }
}

function moduleMatches(pattern: string, moduleCode: string): boolean {
  return pattern.endsWith("*")
    ? moduleCode.startsWith(pattern.slice(0, -1))
    : moduleCode === pattern;
}

function parseList(
  value: string,
  name: string,
  pattern: RegExp,
  example: string,
): string[] {
  const items = value.split(",").map((item) => item.trim());
  const bad = items.find((item) => !pattern.test(item));
  if (bad !== undefined) {
    throw new Error(
      `Invalid ${name} filter "${bad || value}"; expected e.g. ${example}`,
    );
  }
  return items;
}
