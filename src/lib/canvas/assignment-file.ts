import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError } from "@/lib/api-errors";
import { canvasIdSchema } from "@/lib/canvas-mcp/src/tools/canvas-id";
import { inferFileType } from "@/lib/notes/utils/file-spec";
import { INLINE_IMAGE_TYPES, storedObjectHeaders } from "@/lib/storage/inline-content";
import { assignmentFileIds, CANVAS_NOT_FOUND, isCanvasFileRestricted } from "./assignment-materials";
import type { LoadedAssignment } from "./load-assignment";

const attachment = z.object({
  id: canvasIdSchema,
  display_name: z.string().nullish(),
  filename: z.string().nullish(),
  "content-type": z.string().nullish(),
  url: z.string().nullish(),
});
const attemptFiles = z.object({
  assignment_id: canvasIdSchema.optional(),
  user_id: canvasIdSchema.optional(),
  attempt: z.number().int().nullish(),
  attachments: z.array(attachment).nullish(),
});
const ownSubmission = attemptFiles.extend({
  assignment_id: canvasIdSchema,
  user_id: canvasIdSchema,
  submission_history: z.array(attemptFiles).nullish(),
});

const RECONNECT = "Your Canvas token is invalid or expired. Reconnect Canvas in Settings";
const RESTRICTED = "Your lecturer has not made this file available in Canvas.";

interface OpenableFile {
  name: string;
  type: string | null;
  url: string;
}

async function briefFile(loaded: LoadedAssignment, fileId: string): Promise<OpenableFile> {
  const { client, courseId, assignment, url } = loaded;
  if (!assignmentFileIds(assignment, url, courseId).includes(fileId)) {
    throw new ApiError(404, "This file is not part of this assignment.");
  }
  const { data: file, forbidden, unauthorized, error } = await client.getFile(courseId, fileId);
  if (unauthorized) throw new ApiError(409, RECONNECT);
  if (forbidden || (file && isCanvasFileRestricted(file))) throw new ApiError(403, RESTRICTED);
  if (error === CANVAS_NOT_FOUND) throw new ApiError(404, "Your lecturer has removed this file from Canvas.");
  if (!file?.url) throw new ApiError(502, "Could not open this file. Try again.");
  return { name: file.display_name || file.filename || fileId, type: file.content_type ?? null, url: file.url };
}

async function submittedFile(loaded: LoadedAssignment, fileId: string, attempt: number): Promise<OpenableFile> {
  const { client, path, assignmentId } = loaded;
  const result = await client.getPath(`${path}/submissions/self?include[]=submission_history`);
  if (result.unauthorized) throw new ApiError(409, RECONNECT);
  const parsed = ownSubmission.safeParse(result.data);
  if (result.error || result.forbidden || !parsed.success || parsed.data.assignment_id !== assignmentId) {
    throw new ApiError(502, "Could not open this file. Try again.");
  }
  const own = parsed.data;
  const file = [own, ...(own.submission_history ?? [])]
    .filter(
      (entry) =>
        entry.attempt === attempt &&
        (entry.assignment_id ?? assignmentId) === assignmentId &&
        (entry.user_id ?? own.user_id) === own.user_id,
    )
    .flatMap((entry) => entry.attachments ?? [])
    .find((entry) => entry.id === fileId);
  if (!file) throw new ApiError(404, "This file is not part of this assignment.");
  if (!file.url) throw new ApiError(403, RESTRICTED);
  return { name: file.display_name || file.filename || fileId, type: file["content-type"] ?? null, url: file.url };
}

const INLINE_TYPES: ReadonlySet<string> = new Set([...INLINE_IMAGE_TYPES, "application/pdf", "text/plain"]);

// the browser never gets canvas's own type, which is whatever the uploader claimed
function servedType({ name, type }: OpenableFile) {
  const kind = inferFileType(name, type, name);
  if (kind === "pdf") return "application/pdf";
  if (kind === "text" || kind === "note") return "text/plain; charset=utf-8";
  return type ?? undefined;
}

/** The browser only names a file. Its Canvas address stays on the server. */
export async function openAssignmentFile(
  loaded: LoadedAssignment,
  { fileId, attempt, download }: { fileId: string; attempt: number | null; download: boolean },
): Promise<NextResponse> {
  const file = attempt === null ? await briefFile(loaded, fileId) : await submittedFile(loaded, fileId, attempt);
  const opened = await loaded.client.openFile(file.url);
  if (!opened.ok) {
    if (opened.forbidden) throw new ApiError(403, RESTRICTED);
    throw new ApiError(502, "Could not open this file. Try again.");
  }
  if (!opened.value) throw new ApiError(413, "This file is too large to open here. Open it in Canvas.");
  const headers = storedObjectHeaders(servedType(file), download ? new Set() : INLINE_TYPES);
  const disposition = headers["Content-Disposition"] ?? "inline";
  const name = encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return new NextResponse(opened.value, {
    headers: {
      ...headers,
      "Content-Disposition": `${disposition}; filename*=UTF-8''${name}`,
      "Cache-Control": "private, no-store",
    },
  });
}
