import { z } from "zod";
import useNoteTreeStore from "@/lib/notes/state/tree";
import { publishWorkspaceInvalidation } from "@/lib/notes/workspace-invalidation";

export function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

const uploadResponseSchema = z.object({ noteId: z.string(), url: z.string() });

/**
 * Upload a file as its own note in the same folder as `besideNoteId`. The file
 * keeps the normal upload pipeline (extraction, search), and the caller links
 * to the returned note, or shows the file from its URL.
 */
export async function uploadFileBeside(
  file: File,
  besideNoteId: string,
): Promise<{ noteId: string; title: string; url: string }> {
  const form = new FormData();
  form.append("file", file);
  form.append("besideNoteId", besideNoteId);

  const response = await fetch("/api/upload", { method: "POST", body: form });
  if (!response.ok) throw new Error(`upload failed: ${response.status}`);
  const { noteId, url } = uploadResponseSchema.parse(await response.json());

  const { ownerUserId, refreshTree } = useNoteTreeStore.getState();
  if (ownerUserId) publishWorkspaceInvalidation(ownerUserId, "tree");
  void refreshTree().catch(() => {});
  return { noteId, title: file.name, url };
}
