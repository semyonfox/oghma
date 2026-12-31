import { createHash } from "node:crypto";
import { z } from "zod";
import sql from "../../database/pgsql";
import { extractionBundleTitle } from "../notes/extraction-bundle";
import { splitModuleCode } from "../notes/module-code";
import { parseWikiLink, wikiTargetNames } from "../notes/wiki-links";

const plannedFileSchema = z.object({
  index: z.number().int(),
  path: z.string(),
  title: z.string(),
  action: z.enum(["add", "skip"]),
  /** the file was imported before and has changed in the vault since */
  changed: z.boolean(),
  /** null keeps the file's own folders from the ZIP */
  parentId: z.guid().nullable(),
  /** folder names shown in the preview, outermost first */
  folders: z.string().array(),
  course: z.object({ id: z.string(), year: z.string().nullable() }).nullable(),
});
export type PlannedFile = z.infer<typeof plannedFileSchema>;
export const importPlanSchema = z.object({
  files: plannedFileSchema.array(),
  /** left out for being over the size limit. plans saved before this was listed don't have it */
  tooLarge: z.object({ name: z.string(), size: z.number() }).array().default([]),
});

export interface ScannedFile {
  index: number;
  path: string;
  hash: string;
  size: number;
  /** null for anything that isn't text */
  textHash: string | null;
  links: string[];
  sources: string[];
}

export const hashContent = (value: Buffer) => createHash("sha256").update(value).digest("hex");
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const linkTargets = (text: string) =>
  [...text.matchAll(/\[\[([^[\]\n]+)\]\]/g)].map((match) => parseWikiLink(match[1]).target).filter(Boolean);

export function scanFile(index: number, path: string, buffer: Buffer, text: string | null): ScannedFile {
  const sources = /^#+[ \t]+Sources?\b[^\n]*\n([\s\S]*)$/m.exec(text ?? "")?.[1] ?? text ?? "";
  return {
    index,
    path,
    hash: hashContent(buffer),
    size: buffer.length,
    // postgres compares this with md5(content)
    textHash: text === null ? null : createHash("md5").update(text).digest("hex"),
    links: linkTargets(text ?? ""),
    sources: linkTargets(sources),
  };
}

export interface FolderRow {
  id: string;
  title: string;
  parentId: string | null;
  courseId: string | null;
  year: string | null;
}

export interface VaultContents {
  folders: FolderRow[];
  /** notes already here that came from one of these vault paths */
  imported: { path: string; hash: string }[];
  /** notes already here with the same title as one of these files */
  sameName: { title: string; textHash: string; size: number | null }[];
  /** Canvas files already here, with the folder a person would look in */
  canvas: { fileId: string; parentId: string | null }[];
  /** entries an earlier run published but didn't finish */
  unfinished: number[];
}

/** Decides what happens to each file. Nothing is ever overwritten. */
export function planImport(files: ScannedFile[], here: VaultContents): PlannedFile[] {
  const folders = new Map(here.folders.map((folder) => [folder.id, folder]));
  const canvas = new Map(here.canvas.map((file) => [file.fileId, file.parentId]));
  const unfinished = new Set(here.unfinished);

  const trail = (id: string | null): FolderRow[] => {
    const found: FolderRow[] = [];
    for (let next = id; next && found.length < 100;) {
      const folder = folders.get(next);
      if (!folder) break;
      found.unshift(folder);
      next = folder.parentId;
    }
    return found;
  };

  const courses = new Map<string, FolderRow[]>();
  for (const folder of here.folders) {
    const { code } = splitModuleCode(folder.title);
    if (folder.courseId && code) courses.set(code, [...(courses.get(code) ?? []), folder]);
  }
  // the same module in two years is not guessed between
  const courseFor = (path: string): FolderRow | null => {
    for (const segment of path.split("/").slice(0, -1)) {
      // a folder can be the bare code, which splitModuleCode doesn't count as one
      const { code } = splitModuleCode(`${segment} x`);
      const matches = code ? courses.get(code) ?? [] : [];
      if (matches.length === 1) return matches[0];
    }
    return null;
  };

  // the one folder most of a note's sources sit in, if they are in its own course
  const lectureFolder = (file: ScannedFile, course: FolderRow): string => {
    const ids = new Set(file.sources.flatMap((target) => wikiTargetNames(target).canvasFileId ?? []));
    const counts = new Map<string, number>();
    let found = 0;
    for (const id of ids) {
      const parentId = canvas.get(id);
      if (!parentId || !trail(parentId).some((folder) => folder.id === course.id)) continue;
      found++;
      counts.set(parentId, (counts.get(parentId) ?? 0) + 1);
    }
    return [...counts].find(([, count]) => count * 2 > found)?.[0] ?? course.id;
  };

  const placed = new Map<number, { course: FolderRow; parentId: string }>();
  const besideNote = new Map<string, string>();
  for (const file of files) {
    const course = courseFor(file.path);
    if (!course || file.textHash === null) continue;
    const parentId = lectureFolder(file, course);
    placed.set(file.index, { course, parentId });
    for (const target of file.links) {
      const key = `${course.id}/${nameOf(target).toLowerCase()}`;
      if (!besideNote.has(key)) besideNote.set(key, parentId);
    }
  }

  return files.map((file) => {
    const name = nameOf(file.path);
    const before = here.imported.filter((item) => item.path === file.path);
    const { names, canvasFileId } = wikiTargetNames(file.path);
    const same = before.some((item) => item.hash === file.hash) ||
      (canvasFileId !== null && canvas.has(canvasFileId)) ||
      (file.size > 0 && here.sameName.some((note) => names.includes(note.title.toLowerCase()) &&
        (file.textHash === null
          ? before.length === 0 && note.size === file.size
          : note.textHash === file.textHash)));
    const course = placed.get(file.index)?.course ?? courseFor(file.path);
    const parentId = course
      ? placed.get(file.index)?.parentId ?? besideNote.get(`${course.id}/${name.toLowerCase()}`) ?? course.id
      : null;
    const add = !same || unfinished.has(file.index);
    const changed = add && !same && before.length > 0;
    return {
      index: file.index,
      path: file.path,
      title: changed ? name.replace(/(\.[^.]+)?$/, (extension) => ` (updated)${extension}`) : name,
      action: add ? "add" : "skip",
      changed,
      parentId,
      folders: parentId ? trail(parentId).map((folder) => folder.title) : file.path.split("/").slice(0, -1),
      course: course?.courseId ? { id: course.courseId, year: course.year } : null,
    };
  });
}

/** Read-only: what the account already holds that matters for these files. */
export async function loadVaultContents(
  userId: string,
  archive: string,
  files: ScannedFile[],
): Promise<VaultContents> {
  const names = [...new Set(files.flatMap((file) => wikiTargetNames(file.path).names))];
  const paths = files.map((file) => file.path);
  const fileIds = [...new Set(files.flatMap((file) =>
    [file.path, ...file.sources].flatMap((target) => wikiTargetNames(target).canvasFileId ?? [])))];

  const folders = await sql<FolderRow[]>`
    SELECT n.note_id AS id, n.title, t.parent_id AS "parentId",
           CASE WHEN n.canvas_module_id IS NULL AND n.canvas_assignment_id IS NULL
                THEN n.canvas_course_id::text END AS "courseId",
           n.canvas_academic_year AS year
    FROM app.notes n
    JOIN app.tree_items t ON t.note_id = n.note_id AND t.user_id = n.user_id
    WHERE n.user_id = ${userId}::uuid AND n.is_folder AND n.deleted_at IS NULL
  `;
  const imported = await sql<VaultContents["imported"]>`
    SELECT item.vault_path AS path, item.content_hash AS hash
    FROM app.vault_import_items item
    JOIN app.notes n ON n.note_id = item.note_id AND n.user_id = item.user_id AND n.deleted_at IS NULL
    WHERE item.user_id = ${userId}::uuid AND item.vault_path = ANY(${paths}::text[])
  `;
  const sameName = await sql<VaultContents["sameName"]>`
    SELECT n.title, md5(COALESCE(n.content, '')) AS "textHash",
           (SELECT a.file_size::float8 FROM app.attachments a
            WHERE a.note_id = n.note_id AND a.user_id = n.user_id AND a.s3_key = n.s3_key
            LIMIT 1) AS size
    FROM app.notes n
    WHERE n.user_id = ${userId}::uuid AND NOT n.is_folder AND n.deleted_at IS NULL
      AND n.is_import_cache_source = FALSE AND n.extracted_from_note_id IS NULL
      AND lower(n.title) = ANY(${names}::text[])
  `;
  const canvasRows = await sql<{
    fileId: string; title: string; parentId: string | null; parentTitle: string | null; above: string | null;
  }[]>`
    SELECT DISTINCT ON (imported.canvas_file_id) imported.canvas_file_id::text AS "fileId", file.title,
           t.parent_id AS "parentId", parent.title AS "parentTitle", up.parent_id AS above
    FROM app.canvas_imports imported
    JOIN app.notes n ON n.note_id = imported.note_id AND n.user_id = imported.user_id
    JOIN app.notes file ON file.note_id = COALESCE(n.extracted_from_note_id, n.note_id)
     AND file.user_id = n.user_id AND file.deleted_at IS NULL AND file.is_import_cache_source = FALSE
    JOIN app.tree_items t ON t.note_id = file.note_id AND t.user_id = file.user_id
    LEFT JOIN app.notes parent ON parent.note_id = t.parent_id AND parent.user_id = t.user_id
    LEFT JOIN app.tree_items up ON up.note_id = t.parent_id AND up.user_id = t.user_id
    WHERE imported.user_id = ${userId}::uuid
      AND imported.canvas_file_id = ANY(${fileIds}::text[]::bigint[])
    ORDER BY imported.canvas_file_id, file.created_at DESC
  `;
  const unfinished = await sql<{ index: number }[]>`
    SELECT entry.entry_index AS index
    FROM app.vault_import_entries entry
    JOIN app.notes n ON n.note_id = entry.note_id AND n.user_id = entry.user_id AND n.deleted_at IS NULL
    WHERE entry.user_id = ${userId}::uuid AND entry.archive_fingerprint = ${archive}
      AND entry.finished_at IS NULL
  `;

  return {
    folders,
    imported,
    sameName,
    // a pdf sits in a folder of its own name with its text, so step out of that
    canvas: canvasRows.map((row) => ({
      fileId: row.fileId,
      parentId: row.above && row.parentTitle === extractionBundleTitle(row.title) ? row.above : row.parentId,
    })),
    unfinished: unfinished.map((row) => row.index),
  };
}
