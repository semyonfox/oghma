import path from "node:path";
import { errorMessage, parseJson, readOptionalText, writeAtomic } from "./files.ts";

export interface Paper {
  id: string;
  filename: string;
  moduleCode: string;
  academicYear: string;
  sitting: string;
  component: string;
  period: string;
  title: string;
  url?: string;
  localPath?: string;
  sha256?: string;
  extractedPath?: string;
  archiveId?: string;
  language?: "ga";
}

export interface Catalogue {
  version: 1;
  papers: Paper[];
  scannedAt?: string;
  complete?: boolean;
}

export interface Rules {
  // collection name -> module patterns such as "CT213" or "CT3*"
  collections: Record<string, string[]>;
  // topic name -> keywords searched for in question text
  topics: Record<string, string[]>;
}

const CATALOGUE_FILE = "catalogue.json";

// archive filenames are YEAR_YEAR_MODULE_COMPONENT_SITTING_PERIOD.pdf
const FILENAME_PATTERN =
  /^(?<startYear>\d{4})_(?<endYear>\d{4})_(?<moduleCode>[A-Z]{2,}\d+[A-Z0-9.]*)_(?<component>[A-Z0-9]+)_(?<sitting>\d+)_(?<period>\d+)\.pdf$/i;

export const EXPECTED_FILENAME = "YEAR_YEAR_MODULE_COMPONENT_SITTING_PERIOD.pdf";

export const MODULE_FILTER = /^[A-Z0-9.]+\*?$/i;

const SHA256_HEX = /^[0-9a-f]{64}$/;

const PAPER_KEYS = new Set([
  "id",
  "filename",
  "moduleCode",
  "academicYear",
  "sitting",
  "component",
  "period",
  "title",
  "url",
  "localPath",
  "sha256",
  "extractedPath",
  "archiveId",
  "language",
]);

const DERIVED_KEYS = [
  "moduleCode",
  "academicYear",
  "sitting",
  "component",
  "period",
] as const;

const CATALOGUE_KEYS = new Set(["version", "papers", "scannedAt", "complete"]);

const RULES_KEYS = new Set(["collections", "topics"]);

export function paperFromFilename(filename: string, title = ""): Paper {
  const groups = FILENAME_PATTERN.exec(filename)?.groups;
  const startYear = groups?.startYear;
  const endYear = groups?.endYear;
  const moduleCode = groups?.moduleCode?.toUpperCase();
  const component = groups?.component?.toUpperCase();
  const sitting = groups?.sitting;
  const period = groups?.period;

  if (
    startYear === undefined ||
    endYear === undefined ||
    moduleCode === undefined ||
    component === undefined ||
    sitting === undefined ||
    period === undefined
  ) {
    throw new Error(
      `Unsupported exam-paper filename: ${filename} (expected ${EXPECTED_FILENAME})`,
    );
  }

  const canonical = `${startYear}_${endYear}_${moduleCode}_${component}_${sitting}_${period}.pdf`;
  return {
    id: canonical.toLowerCase(),
    filename: canonical,
    moduleCode,
    academicYear: `${startYear}/${endYear}`,
    sitting,
    component,
    period,
    title,
  };
}

function validatePaper(value: unknown): Paper {
  if (!isRecord(value)) {
    throw new Error("paper must be an object");
  }
  rejectUnknownKeys(value, PAPER_KEYS, "paper");

  const filename = requireString(value, "filename", "paper");
  const paper = paperFromFilename(
    filename,
    requireString(value, "title", `paper ${filename}`),
  );

  if (paper.filename !== filename) {
    throw new Error(
      `paper ${filename}: filename must be written as ${paper.filename}`,
    );
  }
  const archiveId = optionalString(value, "archiveId", `paper ${filename}`);
  if (archiveId !== undefined) {
    if (!/^\d+$/.test(archiveId)) throw new Error("Invalid archive paper ID");
    paper.archiveId = archiveId;
    paper.id += "@" + archiveId;
  }
  if (value.language !== undefined) {
    if (value.language !== "ga") throw new Error("Invalid paper language");
    paper.language = "ga";
    paper.id += "@ga";
  }
  if (value.id !== paper.id)
    throw new Error(`paper ${filename}: invalid identity`);
  // check filename metadata before using it for filtering or paths
  for (const key of DERIVED_KEYS) {
    if (value[key] !== paper[key]) {
      throw new Error(
        `paper ${filename}: ${key} must be ${JSON.stringify(paper[key])}`,
      );
    }
  }

  const url = optionalString(value, "url", `paper ${filename}`);
  if (url !== undefined) {
    checkUrl(url, filename);
    paper.url = url;
  }

  const localPath = optionalString(value, "localPath", `paper ${filename}`);
  if (localPath !== undefined) {
    checkRelative(localPath, `paper ${filename}: localPath`);
    paper.localPath = localPath;
  }

  const sha256 = optionalString(value, "sha256", `paper ${filename}`);
  if (sha256 !== undefined) {
    if (!SHA256_HEX.test(sha256)) {
      throw new Error(
        `paper ${filename}: sha256 must be 64 lowercase hex characters`,
      );
    }
    paper.sha256 = sha256;
  }

  const extractedPath = optionalString(
    value,
    "extractedPath",
    `paper ${filename}`,
  );
  if (extractedPath !== undefined) {
    checkRelative(extractedPath, `paper ${filename}: extractedPath`);
    paper.extractedPath = extractedPath;
  }

  return paper;
}

export async function readCatalogue(root: string): Promise<Catalogue> {
  const file = path.join(root, CATALOGUE_FILE);
  const text = await readOptionalText(file);
  if (text === undefined) {
    return { version: 1, papers: [] };
  }
  return validateCatalogue(parseJson(text, file), file);
}

export async function saveCatalogue(
  root: string,
  catalogue: Catalogue,
): Promise<void> {
  const file = path.join(root, CATALOGUE_FILE);
  // round trip so nothing is written that readCatalogue would later refuse
  const checked = validateCatalogue(
    JSON.parse(JSON.stringify(catalogue)),
    file,
  );
  await writeAtomic(file, `${JSON.stringify(checked, null, 2)}\n`);
}

// explicitly requested rules must exist
export async function readRules(filename?: string): Promise<Rules> {
  if (filename === undefined) {
    return { collections: {}, topics: {} };
  }
  const text = await readOptionalText(filename);
  if (text === undefined) throw new Error(`Rules file not found: ${filename}`);
  return validateRules(parseJson(text, filename), filename);
}

export function safePath(root: string, relative: string): string {
  checkRelative(relative, "path");
  const base = path.resolve(root);
  const resolved = path.resolve(base, ...relative.split("/"));
  const fromBase = path.relative(base, resolved);

  if (
    fromBase === "" ||
    fromBase.startsWith("..") ||
    path.isAbsolute(fromBase)
  ) {
    throw new Error(`path ${relative} escapes ${base}`);
  }
  return resolved;
}

function validateCatalogue(value: unknown, source: string): Catalogue {
  if (!isRecord(value)) {
    throw new Error(`${source}: catalogue must be an object`);
  }
  rejectUnknownKeys(value, CATALOGUE_KEYS, source);
  if (value.version !== 1) {
    throw new Error(
      `${source}: unsupported catalogue version ${JSON.stringify(value.version)}`,
    );
  }
  if (!Array.isArray(value.papers)) {
    throw new Error(`${source}: papers must be an array`);
  }

  const seen = new Set<string>();
  const papers = value.papers.map((item: unknown, index) => {
    let paper: Paper;
    try {
      paper = validatePaper(item);
    } catch (error) {
      throw new Error(`${source}: papers[${index}]: ${errorMessage(error)}`, {
        cause: error,
      });
    }
    if (seen.has(paper.id)) {
      throw new Error(`${source}: duplicate paper ${paper.id}`);
    }
    seen.add(paper.id);
    return paper;
  });

  const catalogue: Catalogue = { version: 1, papers };
  const scannedAt = optionalString(value, "scannedAt", source);
  if (scannedAt !== undefined) {
    if (Number.isNaN(Date.parse(scannedAt))) {
      throw new Error(`${source}: scannedAt must be a date`);
    }
    catalogue.scannedAt = scannedAt;
  }
  if (value.complete !== undefined) {
    if (typeof value.complete !== "boolean") {
      throw new Error(`${source}: complete must be true or false`);
    }
    catalogue.complete = value.complete;
  }
  return catalogue;
}

function validateRules(value: unknown, source: string): Rules {
  if (!isRecord(value)) {
    throw new Error(
      `${source}: rules must be an object like {"collections": {}, "topics": {}}`,
    );
  }
  rejectUnknownKeys(value, RULES_KEYS, source);
  return {
    collections: stringLists(
      value.collections,
      `${source}: collections`,
      (item) =>
        MODULE_FILTER.test(item)
          ? undefined
          : "must be a module code or prefix like CT213 or CT3*",
    ),
    topics: stringLists(value.topics, `${source}: topics`, () => undefined),
  };
}

function stringLists(
  value: unknown,
  context: string,
  problem: (item: string) => string | undefined,
): Record<string, string[]> {
  if (value === undefined) {
    return {};
  }
  if (!isRecord(value)) {
    throw new Error(`${context} must be an object of name -> list of strings`);
  }
  // fromEntries defines own properties, so a "__proto__" name can't touch the prototype
  return Object.fromEntries(
    Object.entries(value).map(([name, items]) => {
      if (name.trim() === "") {
        throw new Error(`${context}: names must not be empty`);
      }
      if (!Array.isArray(items)) {
        throw new Error(`${context}.${name} must be a list of strings`);
      }
      const strings = items.map((item: unknown) => {
        if (typeof item !== "string" || item.trim() === "") {
          throw new Error(
            `${context}.${name} must contain only non-empty strings`,
          );
        }
        const reason = problem(item.trim());
        if (reason !== undefined) {
          throw new Error(`${context}.${name}: "${item}" ${reason}`);
        }
        return item.trim();
      });
      return [name, strings];
    }),
  );
}

function checkUrl(value: string, filename: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`paper ${filename}: url is not a valid URL`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`paper ${filename}: url must be http or https`);
  }
  if (url.username !== "" || url.password !== "") {
    throw new Error(`paper ${filename}: url must not contain credentials`);
  }
}

// catalogue paths are relative, use "/" and never step outside the library root
function checkRelative(value: string, context: string): void {
  const segments = value.split("/");
  if (
    value === "" ||
    value.includes("\0") ||
    value.includes("\\") ||
    path.posix.isAbsolute(value) ||
    path.win32.isAbsolute(value) ||
    segments.some(
      (segment) => segment === "" || segment === "." || segment === "..",
    )
  ) {
    throw new Error(
      `${context} must be a plain relative path, got ${JSON.stringify(value)}`,
    );
  }
}

function rejectUnknownKeys(
  value: Record<string, unknown>,
  allowed: Set<string>,
  context: string,
): void {
  const unknown = Object.keys(value).find((key) => !allowed.has(key));
  if (unknown !== undefined) {
    throw new Error(`${context}: unknown field "${unknown}"`);
  }
}

function requireString(
  value: Record<string, unknown>,
  key: string,
  context: string,
): string {
  const field = value[key];
  if (typeof field !== "string") {
    throw new Error(`${context}: ${key} must be a string`);
  }
  return field;
}

function optionalString(
  value: Record<string, unknown>,
  key: string,
  context: string,
): string | undefined {
  return value[key] === undefined
    ? undefined
    : requireString(value, key, context);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
