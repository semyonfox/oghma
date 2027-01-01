"use client";

import { boundedChatHistory } from "@/lib/chat/request-history";
import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useLayoutEffect,
  useEffectEvent,
} from "react";
import type { LlmThinkingMode } from "@/lib/ai-config";
import { CHAT_RATE_LIMITED_MESSAGE, toFriendlyChatError } from "@/lib/friendly-errors";
import { parsePersonalAiMessage } from "@/lib/personal-ai";
import type { ChatContextItem, Message } from "@/lib/chat/types";
import { formatClientDateTime } from "@/lib/chat/client-date-time";
import {
  consumeBackgroundGeneration,
  consumeChatStream,
  logChatStream,
  resolveResumeAssistantId,
} from "@/lib/chat/client-stream";
import {
  fetchChatSessionUpdate,
  reconcileChatMessages,
  type ChatTranscript,
} from "@/lib/chat/hooks/use-chat-persistence";

function makeId(): string {
  return `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function emptyAnswer(id: string): Message {
  return {
    id,
    role: "assistant",
    content: "",
    parts: [],
    sources: [],
    timestamp: Date.now(),
  };
}

interface UseChatStreamOptions {
  t: (key: string) => string;
  noteId?: string;
  noteTitle?: string;
  selectedNotes: ChatContextItem[];
  selectedFolders: ChatContextItem[];
  thinkingMode: LlmThinkingMode;
  /** whether to retrieve note context (RAG). Off = plain chat, saves tokens. */
  useRag: boolean;
  /** Session selected by the URL. This remains authoritative over local state. */
  controlledSessionId?: string;
  /** Existing route sessions cannot send until their durable state is restored. */
  sessionReady: boolean;
  onSessionCreated?: (sessionId: string, title: string) => void;
  /** called when a stream completes — useful for refreshing session list order */
  onStreamComplete?: (sessionId: string | null, generationId?: string) => void;
  /** Re-run route restoration after a terminal transport failure. */
  onTerminalFailure?: (sessionId: string) => void;
}

interface UseChatStreamResult {
  transcript: ChatTranscript;
  setTranscript: React.Dispatch<React.SetStateAction<ChatTranscript>>;
  sessionId: string | null;
  setSessionId: React.Dispatch<React.SetStateAction<string | null>>;
  loading: boolean;
  error: string | null;
  setError: React.Dispatch<React.SetStateAction<string | null>>;
  send: (
    text: string,
    history: { role: string; content: string }[],
  ) => Promise<void>;
  cancel: () => void;
  resume: (generationId: string) => Promise<void>;
}

export function requestGenerationCancel(generationId: string): void {
  void fetch(`/api/chat/generations/${generationId}/cancel`, {
    method: "POST",
  }).catch(() => {});
}

function clearDraft(sid: string | null): void {
  if (!sid) return;
  try {
    sessionStorage.removeItem(`chat-draft:${sid}`);
  } catch {
    // ignore
  }
}

interface ChatOperation {
  id: number;
  routeSessionId: string | null;
  createdSessionId: string | null;
  controller: AbortController;
}

export function isChatOperationCurrent(
  operation: Pick<ChatOperation, "id" | "routeSessionId" | "createdSessionId">,
  activeOperationId: number | null,
  routeSessionId: string | null,
): boolean {
  const ownsCreatedRoute =
    operation.routeSessionId === null &&
    operation.createdSessionId !== null &&
    operation.createdSessionId === routeSessionId;
  return (
    operation.id === activeOperationId &&
    (operation.routeSessionId === routeSessionId || ownsCreatedRoute)
  );
}

export function useChatStream(
  options: UseChatStreamOptions,
): UseChatStreamResult {
  const {
    t,
    noteId,
    noteTitle,
    selectedNotes,
    selectedFolders,
    thinkingMode,
    useRag,
    controlledSessionId,
    sessionReady,
    onSessionCreated,
    onStreamComplete,
    onTerminalFailure,
  } = options;

  const [transcript, setTranscript] = useState<ChatTranscript>({ messages: [], nextCursor: null });
  const { messages } = transcript;
  const setMessages = useCallback((update: React.SetStateAction<Message[]>) => {
    setTranscript((current) => {
      const messages = typeof update === "function" ? update(current.messages) : update;
      return messages === current.messages ? current : { ...current, messages };
    });
  }, []);
  const messagesRef = useRef<Message[]>(messages);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const thinkingStartRef = useRef<number | null>(null);
  // durable background generation being consumed — lets Stop cancel the worker
  const activeGenerationRef = useRef<string | null>(null);
  const generationCursorRef = useRef<{
    generationId: string;
    eventId: string;
  } | null>(null);
  // Stop pressed while POST /api/chat is still creating the generation. The
  // server may already have queued it, so aborting the request would orphan a
  // running answer; cancel it as soon as its id arrives instead
  const pendingStartRef = useRef<{
    operationId: number;
    stopRequested: boolean;
  } | null>(null);
  const mountedRef = useRef(true);
  const operationIdRef = useRef(0);
  const activeOperationRef = useRef<ChatOperation | null>(null);
  const createdSessionRef = useRef<string | null>(null);
  const routeSessionIdRef = useRef<string | null>(controlledSessionId ?? null);

  const isCurrent = (operation: ChatOperation): boolean => {
    return Boolean(
      mountedRef.current &&
        isChatOperationCurrent(
          operation,
          activeOperationRef.current?.id ?? null,
          routeSessionIdRef.current,
        ),
    );
  };

  const beginOperation = (): ChatOperation => {
    activeOperationRef.current?.controller.abort();
    const operation = {
      id: ++operationIdRef.current,
      routeSessionId: routeSessionIdRef.current,
      createdSessionId: null,
      controller: new AbortController(),
    };
    activeOperationRef.current = operation;
    return operation;
  };

  const detachOperation = (operation?: ChatOperation): void => {
    const active = activeOperationRef.current;
    if (!active || (operation && active.id !== operation.id)) return;
    active.controller.abort();
    activeOperationRef.current = null;
  };

  const cancel = () => {
    const generationId = activeGenerationRef.current;
    if (generationId) {
      // Keep delivery attached until the worker saves the cancelled output.
      requestGenerationCancel(generationId);
      return;
    }
    const pendingStart = pendingStartRef.current;
    if (
      pendingStart &&
      pendingStart.operationId === activeOperationRef.current?.id
    ) {
      pendingStart.stopRequested = true;
      return;
    }
    detachOperation();
    if (!mountedRef.current) return;
    setLoading(false);
    // trim trailing empty assistant message if nothing was streamed yet
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (last?.role === "assistant" && !last.content.trim() && !last.thinking) {
        return prev.slice(0, -1);
      }
      return prev;
    });
  };

  // stable ref for sessionId so stream handlers see the latest value
  const sessionIdRef = useRef<string | null>(null);

  // async stream handlers read the latest render through these refs. a layout
  // effect syncs them on every commit, before any other effect reads them
  useLayoutEffect(() => {
    messagesRef.current = messages;
    routeSessionIdRef.current = controlledSessionId ?? null;
    sessionIdRef.current = sessionId;
  });

  const detachFromEffect = useEffectEvent(() => detachOperation());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      detachFromEffect();
    };
  }, []);

  useEffect(() => {
    const nextSessionId = controlledSessionId ?? null;
    const adoptingCreatedSession =
      nextSessionId !== null && createdSessionRef.current === nextSessionId;
    createdSessionRef.current = null;
    if (!adoptingCreatedSession) {
      detachFromEffect();
      activeGenerationRef.current = null;
      generationCursorRef.current = null;
      setTranscript({ messages: [], nextCursor: null });
      setLoading(false);
      setError(null);
    }
    sessionIdRef.current = nextSessionId;
    setSessionId(nextSessionId);
  }, [controlledSessionId]);

  const handleNewSession = (
    operation: ChatOperation,
    newSessionId: string | undefined,
    userText: string,
  ): void => {
    if (!isCurrent(operation)) return;
    if (newSessionId && newSessionId !== sessionIdRef.current) {
      if (operation.routeSessionId === null) {
        operation.createdSessionId = newSessionId;
        createdSessionRef.current = newSessionId;
      }
      sessionIdRef.current = newSessionId;
      setSessionId(newSessionId);
      onSessionCreated?.(newSessionId, userText.slice(0, 60));
    }
  };

  const consumeStream = (
    operation: ChatOperation,
    body: ReadableStream<Uint8Array>,
    assistantId: string,
    userText: string,
    onEventId?: (id: string) => void,
  ) =>
    consumeChatStream({
      body,
      assistantId,
      userText,
      thinkingStartRef,
      setMessages: (update) => {
        if (isCurrent(operation)) setMessages(update);
      },
      onSession: (newSessionId, text) =>
        handleNewSession(operation, newSessionId, text),
      onEventId,
      translate: t,
      signal: operation.controller.signal,
      isActive: () => isCurrent(operation),
    });

  const consumeGeneration = (
    operation: ChatOperation,
    generationId: string,
    assistantId: string,
    userText: string,
  ) =>
    consumeBackgroundGeneration({
      generationId,
      afterId:
        generationCursorRef.current?.generationId === generationId
          ? generationCursorRef.current.eventId
          : "0-0",
      onEventId: (eventId) => {
        if (isCurrent(operation)) {
          generationCursorRef.current = { generationId, eventId };
        }
      },
      assistantId,
      userText,
      signal: operation.controller.signal,
      activeGenerationRef,
      consumeStream: (body, targetAssistantId, text, onEventId) =>
        consumeStream(operation, body, targetAssistantId, text, onEventId),
    });

  const reconcileDurableSession = async (operation: ChatOperation): Promise<boolean> => {
    const durableSessionId = sessionIdRef.current;
    if (!durableSessionId || !isCurrent(operation)) return false;
    try {
      const snapshot = await fetchChatSessionUpdate(
        durableSessionId,
        messagesRef.current,
        operation.controller.signal,
      );
      if (!isCurrent(operation)) return false;
      // A failed connection can leave the worker running. Keep its visible
      // partial output until a terminal snapshot can replace it.
      if (snapshot.generating) return false;
      setTranscript((current) =>
        reconcileChatMessages(current, snapshot),
      );
      clearDraft(durableSessionId);
      return true;
    } catch {
      if (!operation.controller.signal.aborted) {
        logChatStream("warn", "durable session reconciliation failed");
      }
      return false;
    }
  };

  const followGeneration = async (
    operation: ChatOperation,
    generationId: string,
    assistantId: string,
    userText: string,
  ): Promise<void> => {
    await consumeGeneration(operation, generationId, assistantId, userText);
    if (!isCurrent(operation)) return;
    const reconciled = await reconcileDurableSession(operation);
    if (!isCurrent(operation)) return;
    if (!reconciled && sessionIdRef.current) {
      onTerminalFailure?.(sessionIdRef.current);
    }
    if (userText) clearDraft(sessionIdRef.current);
    onStreamComplete?.(sessionIdRef.current, generationId);
  };

  const failOperation = async (
    operation: ChatOperation,
    error: unknown,
    describe: (message: string) => string,
    generationId?: string,
  ): Promise<void> => {
    if (
      !isCurrent(operation) ||
      (error instanceof Error && error.name === "AbortError")
    ) {
      logChatStream("warn", "request aborted by client");
      return;
    }
    logChatStream("error", "stream failed");
    const reconciled = await reconcileDurableSession(operation);
    if (!isCurrent(operation)) return;
    const message = error instanceof Error ? error.message : "";
    // kept in its original wording, which is how the screen knows to offer the switch
    setError(parsePersonalAiMessage(message) ? message : describe(message));
    const failedSessionId = sessionIdRef.current;
    if (!failedSessionId) return;
    if (!reconciled) onTerminalFailure?.(failedSessionId);
    if (!operation.routeSessionId || reconciled) {
      // Even a failed reply may have settled a durable conversation.
      onStreamComplete?.(failedSessionId, generationId);
    }
  };

  const finishOperation = (operation: ChatOperation): void => {
    if (!isCurrent(operation)) return;
    activeOperationRef.current = null;
    setLoading(false);
  };

  const send = async (text: string, history: { role: string; content: string }[]) => {
    if (!text || !sessionReady || loading || activeOperationRef.current) return;

    const operation = beginOperation();
    setError(null);
    thinkingStartRef.current = null;
    const assistantId = makeId();
    setMessages((prev) => [
      ...prev,
      {
        id: makeId(),
        role: "user",
        content: text,
        parts: [{ type: "text", text }],
        timestamp: Date.now(),
      },
      emptyAnswer(assistantId),
    ]);
    setLoading(true);

    const request = async () => {
      logChatStream("info", "starting request");
      const pendingStart = { operationId: operation.id, stopRequested: false };
      pendingStartRef.current = pendingStart;
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: operation.controller.signal,
        body: JSON.stringify({
          message: text,
          noteId,
          noteTitle,
          noteIds: selectedNotes.map((n) => n.id),
          folderIds: selectedFolders.map((f) => f.id),
          selectedNotes,
          selectedFolders,
          sessionId: operation.routeSessionId ?? sessionIdRef.current,
          history: boundedChatHistory(history),
          stream: true,
          background: true,
          thinkingMode,
          useRag,
          clientDateTime: formatClientDateTime(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
      if (typeof data.generationId !== "string") {
        throw new Error("Chat reply has no generation id");
      }
      if (pendingStart.stopRequested) requestGenerationCancel(data.generationId);
      pendingStartRef.current = null;
      handleNewSession(operation, data.sessionId, text);
      await followGeneration(operation, data.generationId, assistantId, text);
    };
    const describe = (message: string) => {
      const friendlyMessage = toFriendlyChatError(message);
      return friendlyMessage === CHAT_RATE_LIMITED_MESSAGE
        ? t("error.chat_rate_limited")
        : friendlyMessage.includes("temporarily unavailable")
          ? t("error.ai_unavailable")
          : t("error.something_went_wrong");
    };
    await request()
      .catch((error: unknown) => failOperation(operation, error, describe))
      .finally(() => {
        if (pendingStartRef.current?.operationId === operation.id) {
          pendingStartRef.current = null;
        }
        finishOperation(operation);
      });
  };

  const resume = async (generationId: string) => {
    if (!generationId || !sessionReady || loading || activeOperationRef.current) return;

    const operation = beginOperation();
    setError(null);
    const proposedAssistantId = makeId();
    const assistantId = resolveResumeAssistantId(
      messagesRef.current,
      proposedAssistantId,
    );
    if (assistantId === proposedAssistantId) {
      setMessages((prev) => [...prev, emptyAnswer(assistantId)]);
    }
    setLoading(true);
    await followGeneration(operation, generationId, assistantId, "")
      .catch((error: unknown) => failOperation(
        operation, error, () => t("error.something_went_wrong"), generationId,
      ))
      .finally(() => finishOperation(operation));
  };

  return {
    transcript,
    setTranscript,
    sessionId,
    setSessionId,
    loading,
    error,
    setError,
    send,
    cancel,
    resume,
  };
}
