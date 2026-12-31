import { generateUUID, isValidUUID } from "@/lib/utils/uuid";
import { Metrics } from "@/lib/metrics";
import sql from "@/database/pgsql";
import type postgres from "postgres";
import { z } from "zod";
import type { MessageMetadata, MessagePart } from "@/lib/chat/types";
import { boundedChatHistory } from "@/lib/chat/request-history";
import type { ChatSessionHistoryResponse, StoredChatMessage } from "@/lib/chat/session-history";

const MAX_HISTORY_MESSAGES = 20;
const MAX_RECENT_ACCESSES = 12;
const TRANSCRIPT_PAGE_ROWS = 40;
const TRANSCRIPT_PAGE_BYTES = 512 * 1024;

const chatHistoryCursorSchema = z.object({
  createdAt: z.iso.datetime({ precision: 6 }).refine((value) => !value.startsWith("0000")),
  id: z.guid(),
});

type ChatHistoryCursor = z.infer<typeof chatHistoryCursorSchema>;

export function decodeChatHistoryCursor(encoded: string): ChatHistoryCursor | null {
  if (!/^[\w-]{1,160}$/.test(encoded)) return null;
  try {
    const bytes = Buffer.from(encoded, "base64url");
    if (bytes.toString("base64url") !== encoded) return null;
    const value: unknown = JSON.parse(bytes.toString("utf8"));
    const result = chatHistoryCursorSchema.safeParse(value);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export interface ChatSessionContextItem {
  id: string;
  title: string;
}

export interface ChatSessionRecentAccess extends ChatSessionContextItem {
  kind: "search-hit" | "read" | "created";
}

export interface ChatSessionContext {
  scope: {
    notes: ChatSessionContextItem[];
    folders: ChatSessionContextItem[];
  };
  recentAccesses: ChatSessionRecentAccess[];
  lastFolder: ChatSessionContextItem | null;
}

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

function normalizeContextItem(value: unknown): ChatSessionContextItem | null {
  if (!value || typeof value !== "object") return null;
  const item = value as { id?: unknown; title?: unknown };
  const id = typeof item.id === "string" ? item.id.trim() : "";
  if (!isValidUUID(id)) return null;
  const title =
    typeof item.title === "string" && item.title.trim()
      ? item.title.trim().slice(0, 200)
      : "Untitled";
  return { id, title };
}

function normalizeContextItems(values: unknown): ChatSessionContextItem[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const items: ChatSessionContextItem[] = [];
  for (const value of values) {
    const item = normalizeContextItem(value);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return items;
}

export function createEmptyChatSessionContext(): ChatSessionContext {
  return {
    scope: {
      notes: [],
      folders: [],
    },
    recentAccesses: [],
    lastFolder: null,
  };
}

export function normalizeChatSessionContext(
  value: unknown,
): ChatSessionContext {
  if (!value || typeof value !== "object") {
    return createEmptyChatSessionContext();
  }

  const context = value as {
    scope?: { notes?: unknown; folders?: unknown };
    recentAccesses?: unknown;
    lastFolder?: unknown;
  };

  const recentAccesses = Array.isArray(context.recentAccesses)
    ? context.recentAccesses
        .map((entry) => {
          if (!entry || typeof entry !== "object") return null;
          const access = entry as {
            id?: unknown;
            title?: unknown;
            kind?: unknown;
          };
          const item = normalizeContextItem(access);
          if (!item) return null;
          const kind =
            access.kind === "search-hit" ||
            access.kind === "read" ||
            access.kind === "created"
              ? access.kind
              : null;
          if (!kind) return null;
          return { ...item, kind } satisfies ChatSessionRecentAccess;
        })
        .filter((entry): entry is ChatSessionRecentAccess => !!entry)
        .slice(0, MAX_RECENT_ACCESSES)
    : [];

  return {
    scope: {
      notes: normalizeContextItems(context.scope?.notes),
      folders: normalizeContextItems(context.scope?.folders),
    },
    recentAccesses,
    lastFolder: normalizeContextItem(context.lastFolder),
  };
}

export async function loadSessionContext(
  sessionId: string,
): Promise<ChatSessionContext> {
  const rows = await sql`
    SELECT context
    FROM app.chat_sessions
    WHERE id = ${sessionId}::uuid
    LIMIT 1
  `;

  return normalizeChatSessionContext(rows[0]?.context);
}

async function updateSessionContext(
  sessionId: string,
  updater: (context: ChatSessionContext) => ChatSessionContext,
): Promise<ChatSessionContext> {
  // Context updates can be triggered by more than one tool during a single
  // generation. Locking the session row keeps their read-modify-write cycle
  // serializable instead of silently dropping one update.
  const database = sql as postgres.Sql;
  return database.begin(async (tx) => {
    const rows = await tx`
      SELECT context
      FROM app.chat_sessions
      WHERE id = ${sessionId}::uuid
      LIMIT 1
      FOR UPDATE
    `;
    const current = normalizeChatSessionContext(rows[0]?.context);
    const next = normalizeChatSessionContext(updater(current));
    await tx`
      UPDATE app.chat_sessions
      SET context = ${JSON.stringify(next)}::text::jsonb,
          updated_at = NOW()
      WHERE id = ${sessionId}::uuid
    `;
    return next;
  });
}

export async function setSessionScope(
  sessionId: string,
  notes: ChatSessionContextItem[],
  folders: ChatSessionContextItem[],
): Promise<ChatSessionContext> {
  return updateSessionContext(sessionId, (context) => ({
    ...context,
    scope: {
      notes: normalizeContextItems(notes),
      folders: normalizeContextItems(folders),
    },
  }));
}

export async function recordSessionAccesses(
  sessionId: string,
  accesses: ChatSessionRecentAccess[],
): Promise<ChatSessionContext> {
  return updateSessionContext(sessionId, (context) => {
    if (accesses.length === 0) return context;

    const merged = [...accesses, ...context.recentAccesses];
    const seen = new Set<string>();
    const recentAccesses: ChatSessionRecentAccess[] = [];

    for (const access of merged) {
      const normalized = normalizeContextItem(access);
      if (!normalized) continue;
      const kind = access.kind;
      if (kind !== "search-hit" && kind !== "read" && kind !== "created") {
        continue;
      }

      const key = `${normalized.id}:${kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      recentAccesses.push({ ...normalized, kind });
      if (recentAccesses.length >= MAX_RECENT_ACCESSES) break;
    }

    return {
      ...context,
      recentAccesses,
    };
  });
}

export async function recordSessionCreatedNote(
  sessionId: string,
  note: ChatSessionContextItem,
  folder?: ChatSessionContextItem | null,
): Promise<ChatSessionContext> {
  return updateSessionContext(sessionId, (context) => {
    const normalizedNote = normalizeContextItem(note);
    const recentAccesses: ChatSessionRecentAccess[] = [
      ...(normalizedNote
        ? [{ ...normalizedNote, kind: "created" as const }]
        : []),
      ...context.recentAccesses,
    ].slice(0, MAX_RECENT_ACCESSES);

    return {
      ...context,
      recentAccesses,
      lastFolder: folder ? normalizeContextItem(folder) : context.lastFolder,
    };
  });
}

export async function persistMessage(
  sessionId: string,
  role: "user" | "assistant",
  content: string,
  options?: {
    parts?: MessagePart[];
    sources?: { id: string; title: string }[];
    metadata?: MessageMetadata;
  },
): Promise<string> {
  const messageId = generateUUID();
  const parts: MessagePart[] =
    options?.parts ?? (content ? [{ type: "text", text: content }] : []);
  const sources = options?.sources;
  const metadata = options?.metadata;
  const database = sql as postgres.Sql;

  // The message and its session status form one observable state transition:
  // restore/poll clients must never see one without the other.
  await database.begin(async (tx) => {
    await tx`
      INSERT INTO app.chat_messages(id, session_id, role, content, parts, sources, metadata)
      VALUES(
        ${messageId}::uuid,
        ${sessionId}::uuid,
        ${role},
        ${content},
        ${tx.json(parts)},
        ${sources ? tx.json(sources) : null},
        ${tx.json(metadata ?? {})}
      )
    `;
    await tx`
      UPDATE app.chat_sessions
      SET generation_status = ${role === "user" ? "generating" : "idle"},
          updated_at = NOW()
      WHERE id = ${sessionId}::uuid
    `;
  });
  return messageId;
}

export async function markChatGenerationFailed(
  sessionId: string,
  userMessageId?: string,
): Promise<void> {
  if (userMessageId !== undefined) {
    // wait for any concurrent session write before checking the latest question
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM app.chat_sessions WHERE id = ${sessionId}::uuid FOR NO KEY UPDATE`;
      await tx`
        UPDATE app.chat_sessions
        SET generation_status = 'failed', updated_at = NOW()
        WHERE id = ${sessionId}::uuid AND generation_status = 'generating'
          AND ${userMessageId}::uuid = (
            SELECT id FROM app.chat_messages
            WHERE session_id = ${sessionId}::uuid
            ORDER BY created_at DESC, id DESC LIMIT 1
          )
          AND NOT EXISTS (
            SELECT 1 FROM app.chat_generations
            WHERE session_id = ${sessionId}::uuid AND status IN ('queued', 'generating')
          )
      `;
    });
    return;
  }

  await sql`
    UPDATE app.chat_sessions
    SET generation_status = 'failed', updated_at = NOW()
    WHERE id = ${sessionId}::uuid
  `;
}

/** Reuse an owned session or create one for a new conversation. */
export async function resolveSession(
  userId: string,
  requestedSessionId: string | undefined,
  noteId: string | undefined,
  messageTitle: string,
): Promise<string> {
  if (requestedSessionId && isValidUUID(requestedSessionId)) {
    const rows = await sql`
      SELECT id FROM app.chat_sessions
      WHERE id = ${requestedSessionId}::uuid AND user_id = ${userId}::uuid
    `;
    if (rows.length > 0) {
      await sql`UPDATE app.chat_sessions SET updated_at = NOW() WHERE id = ${requestedSessionId}::uuid AND user_id = ${userId}::uuid`;
      return requestedSessionId;
    }
  }

  const noteIdValue = noteId && isValidUUID(noteId) ? noteId : null;
  const title = messageTitle.slice(0, 60);
  const sessionId = generateUUID();
  await sql`
    INSERT INTO app.chat_sessions(id, user_id, note_id, title)
    VALUES(${sessionId}::uuid, ${userId}::uuid,
      (SELECT note_id FROM app.notes WHERE note_id = ${noteIdValue}::uuid
       AND user_id = ${userId}::uuid AND deleted_at IS NULL), ${title})
  `;
  void Metrics.chatSessionCreated();
  return sessionId;
}

export async function loadChatMessagePage({
  sessionId,
  userId,
  cursor,
}: {
  sessionId: string;
  userId: string;
  cursor: ChatHistoryCursor | null;
}): Promise<Pick<ChatSessionHistoryResponse, "messages" | "nextCursor">> {
  // budget uncompressed JSON, keeping the newest row whole even if it exceeds the budget
  const rows = await sql<(StoredChatMessage & { has_older: boolean })[]>`
    WITH recent AS (
      SELECT m.id, m.role, m.content, m.parts, m.sources, m.metadata, m.created_at
      FROM app.chat_messages m
      JOIN app.chat_sessions s ON s.id = m.session_id
      WHERE m.session_id = ${sessionId}::uuid AND s.user_id = ${userId}::uuid
        AND (m.created_at, m.id) < (
          ${cursor?.createdAt ?? "infinity"}::text::timestamptz,
          ${cursor?.id ?? "ffffffff-ffff-ffff-ffff-ffffffffffff"}::uuid
        )
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT ${TRANSCRIPT_PAGE_ROWS + 1}
    ), sized AS (
      SELECT recent.*,
        row_number() OVER newest_first AS position,
        sum(octet_length(row_to_json(recent)::text) + 1) OVER newest_first AS bytes,
        lead(id) OVER newest_first IS NOT NULL AS has_older
      FROM recent
      WINDOW newest_first AS (ORDER BY created_at DESC, id DESC ROWS UNBOUNDED PRECEDING)
    )
    SELECT id, role, content, parts, sources, metadata, has_older,
      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
    FROM sized
    WHERE position = 1 OR (position <= ${TRANSCRIPT_PAGE_ROWS} AND bytes <= ${TRANSCRIPT_PAGE_BYTES})
    ORDER BY sized.created_at ASC, id ASC
  `;

  const oldest = rows[0];
  const nextCursor = oldest?.has_older
    ? Buffer.from(JSON.stringify({ createdAt: oldest.created_at, id: oldest.id })).toString("base64url")
    : null;
  return {
    messages: rows.map(({ has_older: _, ...message }) => message),
    nextCursor,
  };
}

/**
 * Load the latest conversation window, in chronological order. Stored answers
 * have no length limit, so the window is bounded by size as well as count
 * before it reaches the prompt or the queued generation payload.
 */
export async function loadHistory(
  sessionId: string,
  requestedSessionId: string | undefined,
  requestHistory: ChatMessage[],
): Promise<ChatMessage[]> {
  let history: readonly { role: string; content: string }[] = requestHistory;

  if (requestedSessionId && isValidUUID(requestedSessionId)) {
    history = await sql<Array<{ role: string; content: string }>>`
      SELECT role, content
      FROM (
        SELECT role, content, created_at, id
        FROM app.chat_messages
        WHERE session_id = ${sessionId}::uuid
        ORDER BY created_at DESC, id DESC
        LIMIT ${MAX_HISTORY_MESSAGES}
      ) recent
      ORDER BY created_at ASC, id ASC
    `;
  }

  return boundedChatHistory(
    history.filter((m) => !!m?.content?.trim()),
  );
}
