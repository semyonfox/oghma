import type { ChatContextItem } from "@/lib/chat/types";

interface ChatRouteContext {
  noteId?: string;
  noteTitle?: string;
  folderId?: string;
  folderTitle?: string;
  selectedNotes?: ChatContextItem[];
  selectedFolders?: ChatContextItem[];
}

function withScope(path: string, {
  noteId,
  noteTitle = "Untitled",
  folderId,
  folderTitle = "Folder",
  selectedNotes = [],
  selectedFolders = [],
}: ChatRouteContext): string {
  const selected = selectedNotes.length > 0 || selectedFolders.length > 0;
  const notes = !selected && noteId ? [{ id: noteId, title: noteTitle }] : selectedNotes;
  const folders = !selected && folderId ? [{ id: folderId, title: folderTitle }] : selectedFolders;
  const query = new URLSearchParams([
    ...notes.flatMap(({ id, title }) => [["noteId", id], ["noteTitle", title]]),
    ...folders.flatMap(({ id, title }) => [["folderId", id], ["folderTitle", title]]),
  ]).toString();
  return query ? `${path}?${query}` : path;
}

export function buildNewChatHref(context: ChatRouteContext = {}): string {
  return withScope("/chat", context);
}

export function buildChatSessionHref(
  sessionId: string,
  context: ChatRouteContext = {},
): string {
  return withScope(`/chat/${sessionId}`, context);
}
