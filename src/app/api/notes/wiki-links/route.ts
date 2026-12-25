import { NextResponse } from "next/server";
import sql from "@/database/pgsql";
import { parseJsonObject, requireAuth, withErrorHandler } from "@/lib/api-error";
import {
  isVaultPath,
  pickWikiTarget,
  wikiLinksRequestSchema,
  wikiTargetNames,
  type WikiCandidate,
  type WikiResolution,
} from "@/lib/notes/wiki-links";
import { inferFileType } from "@/lib/notes/utils/file-spec";
import { validateBody } from "@/lib/validations/schemas";

interface CandidateRow {
  id: string;
  title: string;
  vault_path: string | null;
  s3_key: string | null;
  mime_type: string | null;
  canvas_file_ids: string[];
}

interface Candidate extends WikiCandidate, CandidateRow {}

const AUDIO = /\.(?:mp3|m4a|wav|ogg|flac)$/i;

function mediaOf({ title, s3_key, mime_type }: CandidateRow): Extract<WikiResolution, { status: "found" }>["media"] {
  if (!s3_key) return null;
  // vault imports save pictures without an image type, so the name counts too
  const kind = mime_type?.startsWith("audio/") || AUDIO.test(s3_key)
    ? "audio"
    : inferFileType(title, mime_type, s3_key);
  return kind === "image" || kind === "audio" || kind === "video" ? { kind, s3Key: s3_key } : null;
}

// finds the notes that Obsidian links in one note point at
export const POST = withErrorHandler(async (request) => {
  const user = await requireAuth();
  const parsed = validateBody(wikiLinksRequestSchema, await parseJsonObject(request));
  if (!parsed.success) return parsed.response;
  const { noteId, targets } = parsed.data;

  const wanted = [...new Set(targets)].map((target) => ({ target, ...wikiTargetNames(target) }));
  const names = [...new Set(wanted.flatMap((link) => link.names))];
  const fileIds = [...new Set(wanted.flatMap((link) => link.canvasFileId ?? []))];

  const rows = await sql<CandidateRow[]>`
    WITH canvas AS (
      -- an import can point at the extracted text, and the link means the file
      SELECT COALESCE(note.extracted_from_note_id, note.note_id) AS note_id,
             array_agg(imported.canvas_file_id::text) AS file_ids
      FROM app.canvas_imports imported
      JOIN app.notes note ON note.note_id = imported.note_id AND note.user_id = imported.user_id
      WHERE imported.user_id = ${user.user_id}::uuid
        AND imported.canvas_file_id = ANY(${fileIds}::text[]::bigint[])
        AND note.is_import_cache_source = FALSE
      GROUP BY 1
    )
    SELECT n.note_id AS id, n.title, item.vault_path, n.s3_key,
           (SELECT a.mime_type FROM app.attachments a
            WHERE a.note_id = n.note_id AND a.user_id = n.user_id AND a.s3_key = n.s3_key
            LIMIT 1) AS mime_type,
           COALESCE(canvas.file_ids, '{}') AS canvas_file_ids
    FROM app.notes n
    LEFT JOIN canvas ON canvas.note_id = n.note_id
    LEFT JOIN app.vault_import_items item ON item.note_id = n.note_id AND item.user_id = n.user_id
    WHERE n.user_id = ${user.user_id}::uuid
      AND n.deleted_at IS NULL AND n.is_folder = FALSE AND n.is_import_cache_source = FALSE
      AND (canvas.note_id IS NOT NULL OR lower(n.title) = ANY(${names}::text[])
           OR lower(regexp_replace(item.vault_path, '^.*/', '')) = ANY(${names}::text[]))
    ORDER BY n.created_at DESC, n.note_id
  `;

  const parents = await sql<{ id: string; title: string }[]>`
    WITH RECURSIVE above AS (
      SELECT note_id AS id, parent_id, 1 AS depth
      FROM app.tree_items
      WHERE user_id = ${user.user_id}::uuid
        AND note_id = ANY(${[noteId, ...rows.map((row) => row.id)]}::uuid[])
      UNION ALL
      SELECT above.id, item.parent_id, above.depth + 1
      FROM app.tree_items item
      JOIN above ON item.note_id = above.parent_id
      WHERE item.user_id = ${user.user_id}::uuid AND above.depth < 32
    )
    SELECT above.id, folder.title
    FROM above
    JOIN app.notes folder
      ON folder.note_id = above.parent_id AND folder.user_id = ${user.user_id}::uuid
    ORDER BY above.id, above.depth DESC
  `;
  const folders = new Map<string, string[]>();
  for (const { id, title } of parents) folders.set(id, [...(folders.get(id) ?? []), title]);

  const candidates: Candidate[] = rows.map((row) => ({ ...row, folders: folders.get(row.id) ?? [] }));
  const byName = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    const name = candidate.title.toLowerCase();
    byName.set(name, [...(byName.get(name) ?? []), candidate]);
  }

  const links = Object.fromEntries(wanted.map(({ target, folders: path, names: titles, canvasFileId }) => {
    const exact = canvasFileId
      ? candidates.find((candidate) => candidate.canvas_file_ids.includes(canvasFileId))
      : candidates.find((candidate) => candidate.vault_path && isVaultPath(target, candidate.vault_path));
    const picked = exact ?? pickWikiTarget(
      path,
      titles.flatMap((title) => byName.get(title) ?? []),
      folders.get(noteId) ?? [],
    );
    const link: WikiResolution = typeof picked === "string"
      ? { status: picked }
      : { status: "found", id: picked.id, media: mediaOf(picked) };
    return [target, link];
  }));
  return NextResponse.json({ links });
});
