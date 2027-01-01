import { canvasHtmlToMarkdown, escapeMarkdownText } from "./content-formatting";
import type { CanvasRecord } from "./client";
import type {
  DownloadableFile,
  ExportContext,
  QueryValue,
  RawExportClient,
} from "./raw-export-types";
import { isRecord } from "@/lib/utils/is-record";

export function sanitizeZipPart(value: unknown, fallback: string) {
  const raw = String(value ?? "").trim() || fallback;
  const cleaned = raw
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[\\/]+/g, "-")
    .replace(/^\.+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || fallback).slice(0, 180);
}

export function entryName(file: CanvasRecord) {
  return sanitizeZipPart(
    file.display_name ?? file.filename ?? file.name,
    `canvas-file-${file.id ?? "unknown"}`,
  );
}

function withUniquePath(path: string, seenPaths: Set<string>) {
  let candidate = path;
  let index = 2;
  const dot = path.lastIndexOf(".");
  const split = dot > path.lastIndexOf("/") + 1 ? dot : path.length;
  while (seenPaths.has(candidate)) {
    candidate = `${path.slice(0, split)} (${index})${path.slice(split)}`;
    index += 1;
  }
  seenPaths.add(candidate);
  return candidate;
}

export function pathWithQuery(
  path: string,
  params: Record<string, QueryValue> = {},
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) query.append(`${key}[]`, String(item));
    } else {
      query.set(key, String(value));
    }
  }
  const queryString = query.toString();
  return queryString ? `${path}?${queryString}` : path;
}

function markdownFromHtml(
  title: unknown,
  html: unknown,
  metadata: Record<string, unknown>,
  baseUrl?: string,
) {
  const lines = [`# ${escapeMarkdownText(String(title).replace(/\s+/g, " "))}`, ""];
  for (const [key, value] of Object.entries(metadata)) {
    if (value !== undefined && value !== null && value !== "") {
      lines.push(`- ${key}: ${escapeMarkdownText(String(value).replace(/\s+/g, " "))}`);
    }
  }
  if (Object.keys(metadata).length > 0) lines.push("");
  lines.push(canvasHtmlToMarkdown(typeof html === "string" ? html : "", baseUrl));
  return `${lines.join("\n").trim()}\n`;
}

function addTextEntry({ archive, state }: ExportContext, path: string, content: string) {
  archive.textEntries.push({ path: withUniquePath(path, state.seenPaths), content });
}

export function addJsonEntry(context: ExportContext, path: string, value: unknown) {
  addTextEntry(context, path, `${JSON.stringify(value ?? null, null, 2)}\n`);
}

export function addMarkdownEntry(
  context: ExportContext,
  path: string,
  record: CanvasRecord,
  { title, html, metadata }: { title: unknown; html: unknown; metadata: Record<string, unknown> },
) {
  const baseUrl = typeof record.html_url === "string" ? record.html_url : context.client.baseUrl;
  addTextEntry(context, path, markdownFromHtml(title, html, metadata, baseUrl));
}

export async function getJson(
  client: RawExportClient,
  path: string,
  label: string,
  skipped: string[],
) {
  const { data, forbidden, error } = await client.getPath(path);
  if (forbidden || error) {
    skipped.push(`${label}: ${error ?? "restricted"}`);
    return null;
  }
  return data ?? null;
}

export async function getPaginatedJson(
  client: RawExportClient,
  path: string,
  label: string,
  skipped: string[],
) {
  const { data, forbidden, error } = await client.getPaginatedPath(path);
  if (forbidden || error) {
    skipped.push(`${label}: ${error ?? "restricted"}`);
    return [];
  }
  if (!Array.isArray(data)) {
    skipped.push(`${label}: unexpected response shape`);
    return [];
  }
  return data.filter(isRecord);
}

export function listCanvasCoursePages(
  client: RawExportClient,
  courseId: string,
  label: string,
  skipped: string[],
) {
  return getPaginatedJson(client, `/courses/${encodeURIComponent(courseId)}/pages`, label, skipped);
}

export function collectFile({ archive, state }: ExportContext, file: CanvasRecord, path: string) {
  if (!hasDownloadUrl(file)) {
    state.skipped.push(`${path}: missing download URL`);
    return;
  }
  const fileId = file.id ?? file.uuid ?? null;
  if (fileId != null && state.seenFileIds.has(String(fileId))) return;
  if (fileId != null) state.seenFileIds.add(String(fileId));
  archive.downloads.push({ path: withUniquePath(path, state.seenPaths), file });
}

function hasDownloadUrl(file: CanvasRecord): file is DownloadableFile {
  return typeof file.url === "string" && file.url.length > 0;
}

export function recordArray(value: unknown): CanvasRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function isFileLike(value: unknown): value is DownloadableFile {
  return (
    isRecord(value) &&
    typeof value.url === "string" &&
    Boolean(
      value.display_name ||
      value.filename ||
      value.name ||
      value.content_type ||
      value["content-type"] ||
      value.size,
    )
  );
}

const ATTACHMENT_KEYS = new Set([
  "attachments",
  "attachment",
  "files",
  "file",
  "submission_history",
  "messages",
  "entries",
  "view",
]);

export function collectDownloadableAttachments(
  context: ExportContext,
  value: unknown,
  basePath: string,
) {
  if (!value || typeof value !== "object") return;
  if (isFileLike(value)) {
    collectFile(context, value, `${basePath}/${entryName(value)}`);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectDownloadableAttachments(context, item, basePath);
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (ATTACHMENT_KEYS.has(key)) {
      collectDownloadableAttachments(context, child, `${basePath}/${key}`);
    }
  }
}

export async function saveObject(context: ExportContext, path: string, archivePath: string) {
  const data = await getJson(context.client, path, archivePath, context.state.skipped);
  if (data !== null) addJsonEntry(context, archivePath, data);
  return data;
}

export async function saveRecord(context: ExportContext, path: string, archivePath: string) {
  const data = await getJson(context.client, path, archivePath, context.state.skipped);
  if (!isRecord(data)) return null;
  addJsonEntry(context, archivePath, data);
  return data;
}

export async function saveList(context: ExportContext, path: string, archivePath: string) {
  const data = await getPaginatedJson(context.client, path, archivePath, context.state.skipped);
  addJsonEntry(context, archivePath, data);
  return data;
}

export async function saveListIfAny(context: ExportContext, path: string, archivePath: string) {
  const data = await getPaginatedJson(context.client, path, archivePath, context.state.skipped);
  if (data.length > 0) addJsonEntry(context, archivePath, data);
}

export async function collectGenericPaginated(
  context: ExportContext,
  path: string,
  archivePath: string,
) {
  const data = await saveList(context, path, archivePath);
  collectDownloadableAttachments(context, data, archivePath.replace(/\.json$/, ""));
  return data;
}

export async function collectGenericObject(
  context: ExportContext,
  path: string,
  archivePath: string,
) {
  const data = await saveObject(context, path, archivePath);
  collectDownloadableAttachments(context, data, archivePath.replace(/\.json$/, ""));
}

export async function collectContextFiles(
  context: ExportContext,
  apiBase: string,
  archivePath: string,
  { list, folder } = { list: "files", folder: "downloads" },
) {
  await saveObject(context, `${apiBase}/files/quota`, `${archivePath}/quota.json`);
  await saveList(context, `${apiBase}/folders`, `${archivePath}/folders.json`);
  const files = await saveList(context, `${apiBase}/files`, `${archivePath}/${list}.json`);
  for (const file of files) {
    collectFile(context, file, `${archivePath}/${folder}/${entryName(file)}`);
  }
  await saveListIfAny(
    context,
    `${apiBase}/content_licenses`,
    `${archivePath}/content-licenses.json`,
  );
  return files;
}

export async function collectMedia(context: ExportContext, api: string, path: string) {
  await collectGenericPaginated(context, `${api}/media_objects`, `${path}/media/media-objects.json`);
  await collectGenericPaginated(
    context,
    `${api}/media_attachments`,
    `${path}/media/media-attachments.json`,
  );
}
