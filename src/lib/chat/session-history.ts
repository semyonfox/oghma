import type { ChatSessionContext } from "@/lib/chat/session";

export interface ChatSessionHistoryRequest {
  cursor?: string;
}

export interface StoredChatMessage {
  id: string;
  role: string;
  content: string;
  parts: unknown;
  sources: unknown;
  metadata: unknown;
  created_at: string;
}

export interface ChatSessionHistoryResponse {
  session: {
    id: string;
    title: string;
    note_id: string | null;
    note_title: string | null;
    context: ChatSessionContext;
    generation_status: string;
    active_generation_id: string | null;
    created_at: string;
    updated_at: string;
  };
  messages: StoredChatMessage[];
  nextCursor: string | null;
}
