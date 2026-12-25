import useLayoutStore, { type FileSpec, type PaneId } from "@/lib/notes/state/layout";
import useNoteTreeStore from "@/lib/notes/state/tree";
import { buildFileSpec, type FileDragPayload } from "@/lib/notes/utils/file-spec";

function optionalString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** Resolve a note id to the viewer it needs, from the tree when it is loaded. */
export async function resolveFileSpec(noteId: string): Promise<FileSpec | null> {
  const known = useNoteTreeStore.getState().tree.items[noteId]?.data;
  if (known) return buildFileSpec(known);

  try {
    const response = await fetch(
      `/api/notes/${encodeURIComponent(noteId)}?fields=id,title,s3Key,mimeType`,
      { cache: "no-store" },
    );
    if (!response.ok) return null;
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || !("id" in value)) return null;
    const id = optionalString(value.id);
    if (!id) return null;
    return buildFileSpec({
      id,
      title: "title" in value ? optionalString(value.title) : null,
      s3Key: "s3Key" in value ? optionalString(value.s3Key) : null,
      mimeType: "mimeType" in value ? optionalString(value.mimeType) : null,
    });
  } catch {
    return null;
  }
}

/**
 * Open a link from a note. Files (PDFs, images, video) open in a side tab
 * so reading them never closes the note being written; notes keep navigating.
 * Returns false when the caller should fall back to normal navigation.
 */
export async function openLinkedFileBeside(
  noteId: string,
): Promise<boolean> {
  const { fileId } = useLayoutStore.getState().paneA;
  const file = await resolveFileSpec(noteId);
  if (useLayoutStore.getState().paneA.fileId !== fileId) return true;
  if (!file || file.fileType === "note") return false;
  useLayoutStore.getState().placeFileInPane(file, "B");
  return true;
}

/** Place a dropped file, and take the URL along when it changes the main note. */
export function placeDroppedFile(
  { file, sourcePane }: FileDragPayload,
  target: PaneId,
  navigate: (href: string) => void,
): void {
  const { paneA, placeFileInPane } = useLayoutStore.getState();
  placeFileInPane(file, target, sourcePane);
  const mainId = useLayoutStore.getState().paneA.fileId;
  if (mainId && mainId !== paneA.fileId) navigate(`/notes/${mainId}`);
}
