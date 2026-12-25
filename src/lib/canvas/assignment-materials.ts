import type { CanvasAssignment, CanvasClient, CanvasFile } from "./client";
import { canvasIdForBigintColumn } from "./id";

export const CANVAS_NOT_FOUND = "Canvas API error: 404";

// a hidden file is only missing from the course file list, a link to it can still work
export function isCanvasFileRestricted(file: Pick<CanvasFile, "url" | "locked_for_user" | "hidden_for_user">) {
  return file.locked_for_user === true || (file.hidden_for_user === true && !file.url);
}

/** The file a link points at, when it is a file of this course on this Canvas. */
export function canvasFileId(link: string, baseUrl: string, courseId: string): string | null {
  try {
    const url = new URL(link, baseUrl);
    if (url.origin !== new URL(baseUrl).origin) return null;
    const match = url.pathname.match(/^\/(?:api\/v1\/)?(?:courses\/(\d+)\/)?files\/(\d+)(?:\/(?:download|preview))?\/?$/);
    if (!match || (match[1] && match[1] !== courseId)) return null;
    return canvasIdForBigintColumn(match[2], "Canvas file ID");
  } catch {
    return null;
  }
}

/** Only Canvas file references are importable; never fetch arbitrary description URLs. */
export function assignmentFileIds(assignment: CanvasAssignment, baseUrl: string, courseId: string): string[] {
  const ids = new Set<string>();
  for (const file of assignment.attachments ?? []) {
    ids.add(canvasIdForBigintColumn(file.id, "Canvas file ID"));
  }
  const html = typeof assignment.description === "string" ? assignment.description : "";
  for (const match of html.matchAll(/\b(?:href|src|data-api-endpoint)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const id = canvasFileId((match[1] ?? match[2] ?? match[3]).replace(/&amp;/gi, "&"), baseUrl, courseId);
    if (id) ids.add(id);
  }
  return [...ids];
}

export interface AssignmentMaterialFile {
  id: string;
  file: CanvasFile | null;
  unavailable: boolean;
}

export async function discoverAssignmentMaterials(
  client: Pick<CanvasClient, "baseUrl" | "getFile">,
  courseId: string,
  assignment: CanvasAssignment,
): Promise<AssignmentMaterialFile[]> {
  const ids = assignmentFileIds(assignment, `${client.baseUrl.replace(/\/api\/v1$/, "")}/courses/${courseId}/assignments/${assignment.id}`, courseId);
  const materials: AssignmentMaterialFile[] = [];
  // Serial requests respect Canvas request-cost throttling.
  for (const id of ids) {
    const result = await client.getFile(courseId, id);
    if (result.error && !result.forbidden && result.error !== CANVAS_NOT_FOUND) throw new Error("Could not load assignment materials from Canvas");
    const file = result.data;
    materials.push({ id, file, unavailable: !file || result.forbidden || isCanvasFileRestricted(file) });
  }
  return materials;
}
