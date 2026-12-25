import sql from "@/database/pgsql";
import { loadCanvasAssignment } from "@/lib/canvas/load-assignment";
import { discoverAssignmentMaterials } from "@/lib/canvas/assignment-materials";
import { PROCESSABLE_TYPES, resolveMimeType } from "@/lib/canvas/file-types";
import { isFailedCanvasImport } from "@/lib/canvas/import-state";
import type { RouteParamsContext } from "@/lib/api-error";

interface MaterialImport {
  file_id: string;
  status: string;
  note_id: string | null;
  deleted: boolean;
  pdf_note_id: string | null;
  pdf_key: string | null;
}

export async function loadMaterials(context: RouteParamsContext<{ id: string }>) {
  const loaded = await loadCanvasAssignment(context);
  const { client, courseId, assignment, userId } = loaded;
  const files = await discoverAssignmentMaterials(client, courseId, assignment);
  const imports = files.length ? await sql<MaterialImport[]>`
    SELECT ci.canvas_file_id::text AS file_id, ci.status,
      CASE WHEN n.deleted_at IS NULL THEN n.note_id ELSE NULL END AS note_id,
      n.deleted_at IS NOT NULL AS deleted, pdf.note_id AS pdf_note_id, pdf.s3_key AS pdf_key
    FROM app.canvas_imports ci
    LEFT JOIN app.notes n ON n.note_id = ci.note_id AND n.user_id = ci.user_id
    LEFT JOIN app.notes original ON original.user_id = n.user_id
      AND original.note_id = COALESCE(n.extracted_from_note_id, n.note_id)
      AND original.canvas_import_id = ci.id AND ci.canvas_course_id = ${courseId}::bigint
      AND NOT original.is_folder AND NOT original.is_import_cache_source AND original.deleted_at IS NULL
    LEFT JOIN app.attachments pdf ON pdf.note_id = original.note_id AND pdf.user_id = original.user_id
      AND pdf.s3_key = original.s3_key AND pdf.mime_type = 'application/pdf'
    WHERE ci.user_id = ${userId}::uuid AND ci.canvas_file_id = ANY(${files.map(file => file.id)}::bigint[])
  ` : [];
  const byId = new Map(imports.map(row => [row.file_id, row]));
  const pdfKeys = new Map<string, string>();
  const materials = files.map(({ id, file, unavailable }) => {
    const imported = byId.get(id);
    const mime = resolveMimeType(file?.display_name, file?.content_type);
    const supported = !!mime && PROCESSABLE_TYPES.has(mime);
    const status = imported?.deleted ? "trashed"
      : imported?.status === "complete" ? (imported.note_id ? "imported" : unavailable ? "unavailable" : "unsupported")
      : unavailable ? "unavailable"
      : !supported ? "unsupported"
      : imported && !isFailedCanvasImport(imported.status) ? "importing"
      : "available";
    const noteId = status === "imported" ? imported?.note_id ?? null : null;
    const pdfNoteId = noteId && imported?.pdf_key ? imported.pdf_note_id : null;
    if (pdfNoteId && imported?.pdf_key) pdfKeys.set(pdfNoteId, imported.pdf_key);
    return {
      id, name: file?.display_name || `Canvas file ${id}`, status,
      noteId, pdfNoteId,
      url: `${new URL(client.baseUrl).origin}/courses/${courseId}/files/${id}`,
    };
  });
  return { ...loaded, materials, pdfKeys };
}
