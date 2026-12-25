import { z } from "zod";
import { splitModuleCode } from "./module-code";

const MEDIA_KINDS = ["image", "audio", "video"] as const;

export const wikiResolutionSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("found"),
    id: z.uuid(),
    media: z.object({ kind: z.enum(MEDIA_KINDS), s3Key: z.string() }).nullable(),
  }),
  z.object({ status: z.enum(["missing", "several"]) }),
]);
export type WikiResolution = z.infer<typeof wikiResolutionSchema>;

export const wikiLinksRequestSchema = z.object({
  noteId: z.uuid(),
  targets: z.string().min(1).max(1000).array().max(1000),
});
export const wikiLinksResponseSchema = z.object({
  links: z.record(z.string(), wikiResolutionSchema),
});

export interface WikiLink {
  /** the note's name or vault path, empty for a heading in the same note */
  target: string;
  heading: string | null;
  alias: string | null;
}

/** what stands between the brackets of [[target#heading|alias]] */
export function parseWikiLink(written: string): WikiLink {
  const pipe = written.indexOf("|");
  const address = pipe < 0 ? written : written.slice(0, pipe);
  const hash = address.indexOf("#");
  return {
    target: (hash < 0 ? address : address.slice(0, hash)).trim(),
    heading: hash < 0 ? null : address.slice(address.lastIndexOf("#") + 1).trim() || null,
    alias: pipe < 0 ? null : written.slice(pipe + 1).trim() || null,
  };
}

/** the titles a vault path can have in the app, and the Canvas file it names */
export function wikiTargetNames(target: string) {
  const folders = target.split("/").map((part) => part.trim()).filter(Boolean);
  const name = (folders.pop() ?? "").toLowerCase();
  // files saved from Canvas are named "<file id> - <name>"
  const saved = /^(\d{5,18}) - (.+)$/.exec(name);
  const names = saved ? [name, saved[2]] : [name];
  return {
    folders,
    names: names.flatMap((title) => title.endsWith(".md") ? [title, title.slice(0, -3)] : [title, `${title}.md`]),
    canvasFileId: saved && folders.at(-1)?.toLowerCase() === "files" ? saved[1] : null,
  };
}

/** Whether a link with folders in it is this exact file. The ZIP may start higher or lower than the vault. */
export function isVaultPath(target: string, path: string): boolean {
  const [link, file] = [target, path].map((value) => `/${value.toLowerCase().replace(/\.md$/, "")}`);
  return target.includes("/") && path.includes("/") && (file.endsWith(link) || link.endsWith(file));
}

export interface WikiCandidate {
  id: string;
  /** folder titles from the outermost in */
  folders: string[];
}

const courseOf = (folders: readonly string[]) =>
  folders.map((folder) => splitModuleCode(folder).code).find(Boolean) ?? null;

/**
 * Picks the note a path means, among notes with the right title. Folders in the
 * app needn't match the vault, so the course decides first, then shared folder
 * names, then the course the link was written in. A tie is never guessed.
 */
export function pickWikiTarget<T extends WikiCandidate>(
  folders: readonly string[],
  candidates: readonly T[],
  writtenIn: readonly string[],
): T | "missing" | "several" {
  const course = courseOf(folders);
  const wanted = new Set(folders.map((folder) => folder.toLowerCase()));
  const ranked = candidates
    .filter((candidate) => !course || courseOf(candidate.folders) === course)
    .map((candidate) => ({
      candidate,
      shared: candidate.folders.filter((folder) => wanted.has(folder.toLowerCase())).length,
      near: writtenIn.length > 0 && candidate.folders[0] === writtenIn[0] ? 1 : 0,
    }))
    .sort((a, b) => b.shared - a.shared || b.near - a.near);
  const [best, next] = ranked;
  if (!best) return "missing";
  if (next && next.shared === best.shared && next.near === best.near) return "several";
  return best.candidate;
}
