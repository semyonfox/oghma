import { isRecord } from "@/lib/utils/is-record";

export interface Conversation {
  id: string;
  title: string;
  noteId?: string;
  noteTitle?: string;
  context?: {
    scope?: {
      notes?: ContextItem[];
      folders?: ContextItem[];
    };
  };
  messageCount: number;
  createdAt: number;
  pinned: boolean;
}

export interface ContextItem {
  id: string;
  title: string;
}

function contextItemFrom(value: unknown): ContextItem | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.title !== "string"
  ) {
    return null;
  }
  return { id: value.id, title: value.title };
}

function contextItemsFrom(value: unknown): ContextItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(contextItemFrom)
    .filter((item): item is ContextItem => item !== null);
}

function conversationContextFrom(value: unknown): Conversation["context"] {
  if (!isRecord(value) || !isRecord(value.scope)) return undefined;
  return {
    scope: {
      notes: contextItemsFrom(value.scope.notes),
      folders: contextItemsFrom(value.scope.folders),
    },
  };
}

function conversationFrom(value: unknown): Conversation | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.title !== "string"
  ) {
    return null;
  }

  const createdAt =
    typeof value.created_at === "string" ||
    typeof value.created_at === "number"
      ? new Date(value.created_at).getTime()
      : Number.NaN;
  if (!Number.isFinite(createdAt)) return null;

  return {
    id: value.id,
    title: value.title,
    noteId: typeof value.note_id === "string" ? value.note_id : undefined,
    noteTitle:
      typeof value.note_title === "string" ? value.note_title : undefined,
    context: conversationContextFrom(value.context),
    messageCount:
      typeof value.message_count === "number" ? value.message_count : 0,
    createdAt,
    pinned: value.pinned === true,
  };
}

export async function fetchConversations(): Promise<Conversation[] | null> {
  try {
    const res = await fetch("/api/chat/sessions");
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (!isRecord(data) || !Array.isArray(data.sessions)) return null;
    return data.sessions
      .map(conversationFrom)
      .filter(
        (conversation): conversation is Conversation => conversation !== null,
      );
  } catch {
    return null;
  }
}
