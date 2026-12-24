import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  EXPECTED_FILENAME,
  paperFromFilename,
  safePath,
  type Catalogue,
  type Paper,
} from "./catalogue.ts";
import { errorMessage, optionalLstat, sha256Hex, writeAtomic } from "./files.ts";

const PDF_MAGIC = "%PDF-";

export function pdfPath(paper: Paper): string {
  // rebuilt from the filename so stray characters in other fields can't reach the path
  const canonical = paperFromFilename(paper.filename);
  return path.posix.join(
    "papers",
    canonical.moduleCode,
    yearDirectory(canonical),
    ...(paper.archiveId
      ? [paper.archiveId + (paper.language === "ga" ? "-ga" : "")]
      : []),
    canonical.filename,
  );
}

function validPdf(bytes: Uint8Array): boolean {
  return (
    bytes.length >= PDF_MAGIC.length &&
    [...PDF_MAGIC].every((char, index) => bytes[index] === char.charCodeAt(0))
  );
}

// only sets localPath and sha256 once the bytes are safely on disk
export async function storePdf(
  root: string,
  paper: Paper,
  bytes: Uint8Array,
): Promise<void> {
  if (!validPdf(bytes)) {
    throw new Error(`${paper.filename} is not a PDF (no ${PDF_MAGIC} header)`);
  }

  const relative = pdfPath(paper);
  const target = safePath(root, relative);
  const sha256 = sha256Hex(bytes);
  const stats = await optionalLstat(target);

  if (stats === undefined) {
    await writeAtomic(target, bytes);
  } else {
    if (!stats.isFile()) {
      throw new Error(
        `${relative} exists but is not a regular file; refusing to touch it`,
      );
    }
    if (sha256Hex(await readFile(target)) !== sha256) {
      throw new Error(
        `${relative} already exists with different contents; refusing to overwrite`,
      );
    }
  }

  paper.localPath = relative;
  paper.sha256 = sha256;
}

export async function verifyLocal(
  root: string,
  paper: Paper,
): Promise<boolean> {
  if (paper.localPath === undefined || paper.sha256 === undefined) {
    return false;
  }
  const file = safePath(root, paper.localPath);
  const stats = await optionalLstat(file);
  if (stats === undefined || !stats.isFile()) {
    return false;
  }
  const bytes = await readFile(file);
  return validPdf(bytes) && sha256Hex(bytes) === paper.sha256;
}

export async function importPapers(
  root: string,
  directory: string,
  catalogue: Catalogue,
): Promise<{ imported: number; skipped: string[] }> {
  const source = path.resolve(directory);
  const library = path.resolve(root);
  const byId = new Map(catalogue.papers.map((paper) => [paper.id, paper]));
  const skipped: string[] = [];
  let imported = 0;

  for await (const file of walk(source, library, skipped)) {
    const label = path.relative(source, file) || path.basename(file);

    if (path.extname(file).toLowerCase() !== ".pdf") {
      skipped.push(`${label}: not a PDF`);
      continue;
    }

    let candidate: Paper;
    try {
      candidate = paperFromFilename(path.basename(file));
    } catch {
      skipped.push(
        `${label}: unrecognised filename (expected ${EXPECTED_FILENAME})`,
      );
      continue;
    }

    const bytes = await readFile(file);
    if (!validPdf(bytes)) {
      skipped.push(`${label}: no ${PDF_MAGIC} header`);
      continue;
    }

    const matchingNames = catalogue.papers.filter(
      (paper) => paper.filename === candidate.filename,
    );
    const existing =
      byId.get(candidate.id) ??
      (matchingNames.length === 1 ? matchingNames[0] : undefined);
    if (
      existing?.sha256 === sha256Hex(bytes) &&
      (await verifyLocal(root, existing))
    ) {
      skipped.push(`${label}: already in the library`);
      continue;
    }

    const paper = existing ?? candidate;
    try {
      await storePdf(root, paper, bytes);
    } catch (error) {
      skipped.push(`${label}: ${errorMessage(error)}`);
      continue;
    }

    if (existing === undefined) {
      catalogue.papers.push(paper);
      byId.set(paper.id, paper);
    }
    imported += 1;
  }

  return { imported, skipped };
}

export function yearDirectory(paper: Paper): string {
  return paper.academicYear.replace("/", "-");
}

async function* walk(
  directory: string,
  library: string,
  skipped: string[],
  base = directory,
): AsyncGenerator<string> {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));

  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    const label = path.relative(base, full);

    if (entry.isSymbolicLink()) {
      skipped.push(`${label}: symlink, not followed`);
    } else if (entry.isDirectory()) {
      // importing a folder that contains the library would re-read its own stored copies
      if (full === library) {
        skipped.push(`${label}: library root, not imported`);
      } else {
        yield* walk(full, library, skipped, base);
      }
    } else if (entry.isFile()) {
      yield full;
    } else {
      skipped.push(`${label}: not a regular file`);
    }
  }
}
