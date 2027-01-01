"use client";

import { useState, useEffect, useRef } from "react";
import type { Message } from "@/lib/chat/types";
import { normalizeMessageParts, decodeStoredChatJson } from "@/lib/chat/types";
import type { LlmThinkingMode } from "@/lib/ai-config";
import type { ChatSessionHistoryRequest, ChatSessionHistoryResponse } from "@/lib/chat/session-history";
import { loadMarkdownRenderer } from "@/lib/markdown/lazy-renderer";
import { contextItemsFrom } from "@/lib/chat/conversations";
import { isRecord } from "@/lib/utils/is-record";

const TEXT_CODE_WAIT_MS = 300;

function logChatPersistence(
  message: string,
  details: Record<string, unknown> = {},
): void {
  if (
    process.env.NODE_ENV !== "development" ||
    typeof console === "undefined"
  ) {
    return;
  }
  console.debug(`[chat-persistence] ${message}`, details);
}

interface PersistenceRefs {
  messages: Message[];
  sessionId: string | null;
  loading: boolean;
}

interface UseChatPersistenceOptions {
  controlledSessionId?: string;
}

interface UseChatPersistenceResult {
  thinkingMode: LlmThinkingMode;
  toggleThinking: () => void;
  /** whether note retrieval (RAG) is enabled for new messages */
  useRag: boolean;
  toggleRag: () => void;
  restoredTranscript: ChatTranscript | null;
  restoredGenerating: boolean;
  restored: boolean;
  restoreError: boolean;
  retryRestore: () => void;
  finishBackgroundGeneration: (generationId?: string) => void;
  /** stop polling the session once a live stream has taken over delivery */
  claimBackgroundGeneration: (generationId: string) => void;
  /** true when the server still owns generation for a reopened session */
  backgroundLoading: boolean;
  backgroundGenerationId: string | null;
  /** keep refs in sync so unload handlers see fresh values */
  updateRefs: (refs: PersistenceRefs) => void;
}

export interface ChatTranscript {
  messages: Message[];
  nextCursor: ChatSessionHistoryResponse["nextCursor"];
}

interface ChatSessionSnapshot extends ChatTranscript {
  generating: boolean;
  activeGenerationId: string | null;
}

/** Session messages are append-only; only locally created rows need ID adoption. */
export function reconcileChatMessages(
  current: ChatTranscript,
  saved: ChatTranscript,
): ChatTranscript {
  const byId = new Map(current.messages.map((message, index) => [message.id, index]));
  const firstSaved = saved.messages[0];
  const prefixLength = firstSaved ? byId.get(firstSaved.id) ?? 0 : 0;
  let offset = 0;
  for (let index = saved.messages.length - 1; index >= 0; index--) {
    const previousIndex = byId.get(saved.messages[index].id);
    if (previousIndex !== undefined) {
      offset = previousIndex - index;
      break;
    }
  }
  const reconciled = saved.messages.map((message, index) => {
    const previousIndex = byId.get(message.id);
    const optimistic = current.messages[index + offset];
    const previous = previousIndex !== undefined ? current.messages[previousIndex] :
      (optimistic?.id.startsWith("local-") && optimistic.role === message.role
        ? optimistic
        : undefined);
    return previous
      ? {
          ...message,
          renderKey: previous.renderKey ?? previous.id,
          retrieval: message.retrieval ?? previous.retrieval,
          searchContext: message.searchContext ?? previous.searchContext,
        }
      : message;
  });
  return {
    messages: [...current.messages.slice(0, prefixLength), ...reconciled],
    nextCursor: prefixLength > 0 ? current.nextCursor : saved.nextCursor,
  };
}

/** Fetch the durable PostgreSQL-backed view of a chat session. */
export async function fetchChatSessionSnapshot(
  sessionId: string,
  signal?: AbortSignal,
  { cursor }: ChatSessionHistoryRequest = {},
): Promise<ChatSessionSnapshot> {
  const query = cursor === undefined ? "" : `?${new URLSearchParams({ cursor })}`;
  const response = await fetch(`/api/chat/sessions/${sessionId}${query}`, {
    signal,
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Unable to restore conversation (${response.status})`);
  }

  const data: unknown = await response.json();
  if (
    !isRecord(data) ||
    !Array.isArray(data.messages) ||
    (data.nextCursor !== null && (typeof data.nextCursor !== "string" || !data.nextCursor))
  ) {
    throw new Error("Invalid conversation response");
  }

  const session = isRecord(data.session) ? data.session : {};
  const generating = session.generation_status === "generating";
  return {
    messages: mapStoredChatMessages(data.messages),
    nextCursor: data.nextCursor,
    generating,
    activeGenerationId:
      generating && typeof session.active_generation_id === "string"
        ? session.active_generation_id
        : null,
  };
}

export async function fetchChatSessionUpdate(
  sessionId: string,
  current: Message[],
  signal: AbortSignal,
): Promise<ChatSessionSnapshot> {
  const latest = await fetchChatSessionSnapshot(sessionId, signal);
  if (latest.generating || current.length === 0) return latest;

  // a reply can fill a page by itself. fetch back to the last saved message
  // so reconciliation can replace optimistic rows without leaving a gap
  const anchor = current.findLast((message) => !/^(local|draft)-/.test(message.id));
  const pages = [latest.messages];
  let page = latest;
  let count = page.messages.length;
  while (page.nextCursor && (anchor
    ? !page.messages.some((message) => message.id === anchor.id)
    : count < current.length)) {
    page = await fetchChatSessionSnapshot(sessionId, signal, { cursor: page.nextCursor });
    pages.push(page.messages);
    count += page.messages.length;
  }
  return { ...latest, messages: pages.reverse().flat(), nextCursor: page.nextCursor };
}

export function mapStoredChatMessages(messages: unknown[]): Message[] {
  return messages.flatMap((value): Message[] => {
    if (
      !isRecord(value) ||
      typeof value.id !== "string" ||
      (value.role !== "user" && value.role !== "assistant") ||
      typeof value.content !== "string"
    ) {
      return [];
    }
    const { id, role, content } = value;
    const decodedMetadata = decodeStoredChatJson(value.metadata);
    const metadata = isRecord(decodedMetadata) ? decodedMetadata : {};
    const thinking = typeof metadata.thinking === "string" ? metadata.thinking : undefined;
    const parts = normalizeMessageParts(value.parts) ?? [];
    // Legacy rows kept one aggregated reasoning field with no positions.
    if (thinking && !parts.some((part) => part.type === "reasoning")) {
      parts.unshift({ type: "reasoning", text: thinking });
    }
    const hasAnswerText = parts.some((part) => part.type === "text" && part.text.trim());
    if (!hasAnswerText && content.trim()) parts.push({ type: "text", text: content });
    return [
      {
        id,
        role,
        content,
        parts,
        thinking,
        thinkingDuration:
          typeof metadata.thinkingDuration === "number"
            ? metadata.thinkingDuration
            : undefined,
        partial: metadata.partial === true,
        error: typeof metadata.error === "string" ? metadata.error : undefined,
        sources: contextItemsFrom(decodeStoredChatJson(value.sources)),
        timestamp: typeof value.created_at === "string" && value.created_at
          ? new Date(value.created_at).getTime()
          : Date.now(),
        rating: typeof value.rating === "number" ? value.rating : null,
      },
    ];
  });
}

// a partial assistant reply saved to sessionStorage on unload, unless the
// durable session already has a newer answer. reading it consumes it
function takeInterruptedDraft(
  sessionId: string,
  messages: Message[],
): Message | null {
  const draftKey = `chat-draft:${sessionId}`;
  try {
    const raw = sessionStorage.getItem(draftKey);
    if (!raw) return null;
    sessionStorage.removeItem(draftKey);
    const draft = JSON.parse(raw) as {
      content: string;
      thinking?: string;
      sources?: { id: string; title: string }[];
      timestamp: number;
    };
    const alreadyHas = messages.some(
      (m) => m.role === "assistant" && m.timestamp >= draft.timestamp,
    );
    if (alreadyHas || !draft.content) return null;
    return {
      id: `draft-${Date.now()}`,
      role: "assistant",
      content: `${draft.content}\n\n*[partial — response was interrupted]*`,
      thinking: draft.thinking,
      sources: draft.sources ?? [],
      timestamp: draft.timestamp,
    };
  } catch {
    // malformed draft or storage unavailable
    return null;
  }
}

/** An on/off choice remembered in this browser. Anything but the saved "off" value means on. */
function useSavedSwitch(key: string, onValue: string, offValue: string) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    setOn(window.localStorage.getItem(key) !== offValue);
  }, [key, offValue]);
  useEffect(() => {
    window.localStorage.setItem(key, on ? onValue : offValue);
  }, [key, on, onValue, offValue]);
  return [on, () => setOn((current) => !current)] as const;
}

/**
 * Manages thinking mode persistence (localStorage) and
 * session restore + draft save/restore (sessionStorage).
 */
export function useChatPersistence({
  controlledSessionId,
}: UseChatPersistenceOptions): UseChatPersistenceResult {
  const [thinking, toggleThinking] = useSavedSwitch("chat-thinking-mode", "auto", "off");
  const [useRag, toggleRag] = useSavedSwitch("chat-use-rag", "true", "false");

  const [restored, setRestored] = useState(false);
  const [restoredSessionId, setRestoredSessionId] = useState<string | null>(
    null,
  );
  const [restoredTranscript, setRestoredTranscript] = useState<ChatTranscript | null>(
    null,
  );
  const [restoredGenerating, setRestoredGenerating] = useState(false);
  const [backgroundLoading, setBackgroundLoading] = useState(false);
  const [backgroundGenerationId, setBackgroundGenerationId] = useState<
    string | null
  >(null);
  const [restoreError, setRestoreError] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const finishedGenerationRef = useRef<string | null>(null);
  // once the stream is attached it delivers every token and reconciles the
  // durable session at the end, so refetching the latest page every 1.5s
  // would only duplicate that work
  const claimedGenerationRef = useRef<string | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const claimBackgroundGeneration = (generationId: string) => {
    claimedGenerationRef.current = generationId;
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = undefined;
    }
  };
  const retryRestore = () => {
    setRestored(false);
    setRestoreAttempt((attempt) => attempt + 1);
  };
  const finishBackgroundGeneration = (generationId?: string) => {
    finishedGenerationRef.current = generationId ?? backgroundGenerationId;
    setBackgroundLoading(false);
    setBackgroundGenerationId(null);
  };

  // refs for restore and unload handlers, kept in sync by the consumer
  const messagesRef = useRef<Message[]>([]);
  const sessionIdRef = useRef<string | null>(null);
  const loadingRef = useRef(false);

  const updateRefs = (refs: PersistenceRefs) => {
    messagesRef.current = refs.messages;
    sessionIdRef.current = refs.sessionId;
    loadingRef.current = refs.loading;
  };

  useEffect(() => {
    finishedGenerationRef.current = null;
    claimedGenerationRef.current = null;
    if (!controlledSessionId) {
      setRestoredSessionId(null);
      setRestoredTranscript(null);
      setBackgroundLoading(false);
      setBackgroundGenerationId(null);
      setRestoreError(false);
      setRestored(true);
      return;
    }

    let cancelled = false;
    let firstLoad = true;
    const controller = new AbortController();

    setRestored(false);
    setRestoredSessionId(controlledSessionId);
    setRestoreError(false);
    setRestoredTranscript(null);
    setBackgroundLoading(false);
    setBackgroundGenerationId(null);

    const load = async () => {
      const current = sessionIdRef.current === controlledSessionId ? messagesRef.current : [];
      const textReady = loadMarkdownRenderer();
      const snapshot = await fetchChatSessionUpdate(controlledSessionId, current, controller.signal);
      // usually shown together, but a slow connection gets plain text rather than nothing
      await Promise.race([textReady, new Promise((resolve) => setTimeout(resolve, TEXT_CODE_WAIT_MS))]);
      if (cancelled) return;
      if (
        snapshot.activeGenerationId &&
        snapshot.activeGenerationId === finishedGenerationRef.current
      ) return;
      setRestoredSessionId(controlledSessionId);
      setRestoredGenerating(snapshot.generating);
      setRestoreError(false);
      setRestored(true);
      setBackgroundLoading(snapshot.generating);
      setBackgroundGenerationId(snapshot.activeGenerationId);

      const draftMsg = firstLoad && !snapshot.generating
        ? takeInterruptedDraft(controlledSessionId, snapshot.messages)
        : null;

      setRestoredTranscript({
        messages: draftMsg ? [...snapshot.messages, draftMsg] : snapshot.messages,
        nextCursor: snapshot.nextCursor,
      });
      firstLoad = false;
      if (
        snapshot.generating &&
        snapshot.activeGenerationId !== claimedGenerationRef.current
      ) {
        pollTimerRef.current = setTimeout(() => void restore(), 1_500);
      }
    };
    const fail = (error: unknown) => {
      if (cancelled || controller.signal.aborted) return;
      logChatPersistence("session restore failed", {
        sessionId: controlledSessionId,
        error: error instanceof Error ? error.message : String(error),
      });
      setRestored(false);
      setRestoreError(true);
      setBackgroundLoading(false);
      setBackgroundGenerationId(null);
    };
    const restore = () => load().catch(fail);
    void restore();
    return () => {
      cancelled = true;
      controller.abort();
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = undefined;
      }
    };
  }, [controlledSessionId, restoreAttempt]);

  // save partial draft on unload / visibility change
  useEffect(() => {
    if (typeof window === "undefined") return;

    const saveDraft = () => {
      if (!loadingRef.current) return;
      const sid = sessionIdRef.current;
      if (!sid) {
        logChatPersistence("skipped draft save without session id");
        return;
      }
      const msgs = messagesRef.current;
      const last = msgs[msgs.length - 1];
      if (!last || last.role !== "assistant" || !last.content) {
        logChatPersistence("skipped draft save without assistant content", {
          hasLastMessage: Boolean(last),
          lastRole: last?.role,
        });
        return;
      }

      const draft = {
        content: last.content,
        thinking: last.thinking,
        sources: last.sources,
        timestamp: last.timestamp,
      };
      try {
        sessionStorage.setItem(`chat-draft:${sid}`, JSON.stringify(draft));
        logChatPersistence("saved partial draft", {
          sessionId: sid,
          contentLength: last.content.length,
          hasThinking: Boolean(last.thinking),
        });
      } catch {
        logChatPersistence("failed to save partial draft", {
          sessionId: sid,
          contentLength: last.content.length,
        });
        // sessionStorage quota exceeded or unavailable
      }
    };

    const handleBeforeUnload = () => {
      logChatPersistence("beforeunload while streaming", {
        loading: loadingRef.current,
      });
      saveDraft();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        logChatPersistence("document hidden while streaming", {
          loading: loadingRef.current,
        });
        saveDraft();
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  const matchesRoute = restoredSessionId === (controlledSessionId ?? null);
  return {
    thinkingMode: thinking ? "auto" : "off",
    toggleThinking,
    useRag,
    toggleRag,
    restoredTranscript: matchesRoute ? restoredTranscript : null,
    restoredGenerating: matchesRoute && restoredGenerating,
    restored: matchesRoute && restored,
    restoreError: matchesRoute && restoreError,
    retryRestore,
    finishBackgroundGeneration,
    claimBackgroundGeneration,
    backgroundLoading: matchesRoute && backgroundLoading,
    backgroundGenerationId: matchesRoute ? backgroundGenerationId : null,
    updateRefs,
  };
}
