"use client";

import {
  FC,
  ReactNode,
  useId,
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useEffectEvent,
  KeyboardEvent,
  FormEvent,
  PointerEvent,
} from "react";
import { PaperAirplaneIcon, StopCircleIcon, DocumentTextIcon, FolderIcon } from "@heroicons/react/24/outline";
import { AiError } from "@/components/ai/ai-error";
import useNoteStore from "@/lib/notes/state/note";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { useChatStream } from "@/lib/chat/hooks/use-chat-stream";
import {
  fetchChatSessionSnapshot,
  reconcileChatMessages,
  type ChatTranscript,
  useChatPersistence,
} from "@/lib/chat/hooks/use-chat-persistence";
import { CHAT_MESSAGE_MAX_CHARS, type Message } from "@/lib/chat/types";
import { loadMarkdownRenderer } from "@/lib/markdown/lazy-renderer";
import { CompactMessageBubble, FullMessageBubble } from "./message-bubble";
import ChatSplash from "./chat-splash";

// re-export types so existing consumers keep working
export type {
  Message,
  
  
  
} from "@/lib/chat/types";
import ChatSourcePanel from "./chat-source-panel";
import { collectNoteActivity } from "./tool-call-pill";

/**
 * Small pill toggle used above the chat input (RAG / thinking). Shares the
 * active/inactive styling and shows a rich hover card describing the option.
 */
export function TogglePill({
  active,
  onClick,
  icon,
  label,
  tooltipTitle,
  tooltipText,
  dense = false,
  tooltipAlign = "left",
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
  tooltipTitle: string;
  tooltipText: string;
  dense?: boolean;
  tooltipAlign?: "left" | "right";
}) {
  const tooltipId = useId();
  return (
    <div className="group relative">
      <button
        type="button"
        onClick={onClick}
        aria-pressed={active}
        aria-describedby={tooltipId}
        className={`peer flex items-center rounded-full border font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
          dense
            ? "min-h-11 gap-1 px-2.5 text-xs lg:min-h-0 lg:px-2 lg:py-[3px]"
            : "min-h-11 gap-1.5 px-3 text-xs lg:min-h-0 lg:py-1"
        } ${
          active
            ? "border-accent bg-accent-soft text-accent hover:text-accent-hover"
            : "border-border bg-surface text-text-tertiary hover:bg-subtle hover:text-text-secondary"
        }`}
      >
        {icon}
        {label}
      </button>
      <div
        id={tooltipId}
        role="tooltip"
        className={`pointer-events-none absolute bottom-full z-50 mb-1.5 flex w-48 flex-col gap-0.5 rounded-radius-md border border-border-subtle bg-surface-elevated px-2 py-1.5 opacity-0 shadow-lg transition-opacity group-hover:opacity-100 peer-focus-visible:opacity-100 ${
          tooltipAlign === "right" ? "right-0" : "left-0"
        }`}
      >
        <span className="text-xs font-semibold text-text">{tooltipTitle}</span>
        <span className="text-[11px] leading-snug text-text-tertiary">
          {tooltipText}
        </span>
      </div>
    </div>
  );
}

interface ChatInterfaceProps {
  /** Compact mode for the inspector sidebar mini-chat */
  compact?: boolean;
  /** Resume an existing chat session by ID */
  sessionId?: string;
  /** Pre-select a note as the chat context */
  noteId?: string;
  noteTitle?: string;
  selectedNotes?: { id: string; title: string }[];
  selectedFolders?: { id: string; title: string }[];
  /** Called when a new session is created server-side (id, title) */
  onSessionCreated?: (sessionId: string, title: string) => void;
  /** Called when the user clears the current scope */
  onClearContext?: () => void;
  /** Called when a stream completes — useful for refreshing session list order */
  onStreamComplete?: (sessionId: string | null) => void;
  onRemoveNote?: (id: string) => void;
  onRemoveFolder?: (id: string) => void;
  /** Optional extra class on the wrapper */
  className?: string;
  /** Keeps a half-written question under this name while the chat is not on screen */
  draftName?: string;
  /** Overrides the compact composer's label */
  placeholder?: string;
  /** Fills the composer without sending, e.g. from "Ask AI Chat" in search */
  initialPrompt?: string;
}

function isChatComposerReady(
  controlledSessionId: string | undefined,
  restored: boolean,
  busy: boolean,
): boolean {
  return !busy && (!controlledSessionId || restored);
}

// retain questions while the side panel closes or changes layout
const composerDrafts = new Map<string, string>();

const ChatInterface: FC<ChatInterfaceProps> = ({
  compact = false,
  sessionId: controlledSessionId,
  noteId,
  noteTitle,
  selectedNotes = [],
  selectedFolders = [],
  onSessionCreated,
  onStreamComplete,
  onRemoveNote,
  onRemoveFolder,
  className = "",
  draftName,
  placeholder,
  initialPrompt,
}) => {
  const { activeLocale, t } = useI18n();

  const ownsMessagesRef = useRef(false);
  const recoveringMessagesRef = useRef(false);
  const resumedGenerationRef = useRef<string | null>(null);
  const appliedSnapshotRef = useRef<ChatTranscript | null>(null);
  const appliedMessagesRef = useRef<Message[] | null>(null);

  const {
    thinkingMode,
    toggleThinking,
    useRag,
    toggleRag,
    restoredTranscript,
    restoredGenerating,
    restored,
    restoreError,
    retryRestore,
    finishBackgroundGeneration,
    claimBackgroundGeneration,
    backgroundLoading,
    backgroundGenerationId,
    updateRefs,
  } = useChatPersistence({
    compact,
    controlledSessionId,
  });

  const retryConversation = () => {
    recoveringMessagesRef.current = true;
    resumedGenerationRef.current = null;
    retryRestore();
  };

  const handleStreamComplete = (completedSessionId: string | null, generationId?: string) => {
    finishBackgroundGeneration(generationId);
    onStreamComplete?.(completedSessionId);
  };

  const {
    transcript,
    setTranscript,
    sessionId,
    setSessionId,
    loading,
    error,
    send,
    cancel,
    resume,
  } = useChatStream({
    t,
    noteId,
    noteTitle,
    selectedNotes,
    selectedFolders,
    thinkingMode,
    useRag,
    controlledSessionId,
    sessionReady: !controlledSessionId || restored,
    onSessionCreated,
    onStreamComplete: handleStreamComplete,
    onTerminalFailure: retryConversation,
  });
  const { messages, nextCursor } = transcript;
  const busy = loading || backgroundLoading;
  const composerDisabled = !isChatComposerReady(
    controlledSessionId,
    restored,
    busy,
  );
  // stays editable while a reply streams so focus and the phone keyboard survive a send
  const composerFieldDisabled = Boolean(controlledSessionId) && !restored;

  // Stop must reach the worker even before the background resume attaches,
  // Use this state when the hook does not know the generation ID yet.
  const stopGenerating = () => {
    if (backgroundGenerationId && !loading) {
      void fetch(`/api/chat/generations/${backgroundGenerationId}/cancel`, {
        method: "POST",
      }).catch(() => {});
    }
    cancel();
  };
  // This reset belongs to navigation, not token or session-state updates, so
  // it reads the live session through an effect event.
  const resetForNavigation = useEffectEvent(() => {
    resumedGenerationRef.current = null;
    appliedSnapshotRef.current = null;
    appliedMessagesRef.current = null;
    // Adopting the URL of a newly created chat must keep its live reply.
    ownsMessagesRef.current = Boolean(
      controlledSessionId &&
        sessionId === controlledSessionId &&
        messages.length > 0,
    );
    if (!ownsMessagesRef.current) recoveringMessagesRef.current = false;
  });
  useEffect(() => {
    resetForNavigation();
  }, [controlledSessionId]);

  // Hydrate once. After streaming starts, only an explicit recovery may adopt
  // a new terminal snapshot; changing the spinner state cannot replay history.
  useEffect(() => {
    if (
      !controlledSessionId ||
      !restored ||
      !restoredTranscript ||
      appliedSnapshotRef.current === restoredTranscript ||
      (ownsMessagesRef.current &&
        (!recoveringMessagesRef.current || restoredGenerating)) ||
      loading
    ) {
      return;
    }
    const nextTranscript = reconcileChatMessages(transcript, restoredTranscript);
    recoveringMessagesRef.current = false;
    appliedSnapshotRef.current = restoredTranscript;
    appliedMessagesRef.current = nextTranscript.messages;
    setSessionId(controlledSessionId);
    setTranscript(nextTranscript);
  }, [
    restoredGenerating,
    transcript,
    restoredTranscript,
    restored,
    controlledSessionId,
    loading,
    setTranscript,
    setSessionId,
  ]);

  useEffect(() => {
    if (
      !restored ||
      !restoredTranscript ||
      (!ownsMessagesRef.current && messages !== appliedMessagesRef.current) ||
      loading ||
      !backgroundGenerationId ||
      resumedGenerationRef.current === backgroundGenerationId
    ) {
      return;
    }
    resumedGenerationRef.current = backgroundGenerationId;
    ownsMessagesRef.current = true;
    claimBackgroundGeneration(backgroundGenerationId);
    void resume(backgroundGenerationId);
  }, [
    backgroundGenerationId,
    claimBackgroundGeneration,
    loading,
    messages,
    restored,
    restoredTranscript,
    resume,
  ]);

  // keep persistence refs in sync for unload handlers
  useEffect(() => {
    updateRefs({ messages, sessionId, loading: busy });
  }, [messages, sessionId, busy, updateRefs]);

  // auto-scroll: follow streaming output only while the user is pinned to the
  // bottom. If they scroll up to read, stop following so the view stays put
  // while the reply keeps generating below.
  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const pinnedToBottomRef = useRef(true);
  const earlierRequestRef = useRef<AbortController | null>(null);
  const scrollAnchorRef = useRef<{ element: Element; top: number } | null>(null);
  const [textReady, setTextReady] = useState(false);
  const [earlierStatus, setEarlierStatus] = useState<"idle" | "loading" | "error">("idle");

  useLayoutEffect(() => () => {
    earlierRequestRef.current?.abort();
    earlierRequestRef.current = null;
    scrollAnchorRef.current = null;
  }, [controlledSessionId]);

  const holdScrollPosition = () => {
    const el = scrollRef.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const onScreen = [...el.querySelectorAll("[data-chat-message]")]
      .map((element) => ({ element, top: element.getBoundingClientRect().top, bottom: element.getBoundingClientRect().bottom }))
      .filter((m) => m.bottom > box.top && m.top < box.bottom);
    const startsOnScreen = onScreen.find((m) => m.top >= box.top);
    const held = startsOnScreen ?? onScreen[0];
    if (held) scrollAnchorRef.current = { element: held.element, top: held.top };
  };

  const loadEarlierMessages = async () => {
    if (!sessionId || !nextCursor || earlierRequestRef.current) return;
    const controller = new AbortController();
    earlierRequestRef.current = controller;
    setEarlierStatus("loading");
    const page = await fetchChatSessionSnapshot(sessionId, controller.signal, { cursor: nextCursor })
      .catch(() => null);
    if (earlierRequestRef.current !== controller) return;
    earlierRequestRef.current = null;
    if (!page) {
      setEarlierStatus("error");
      return;
    }

    holdScrollPosition();
    setTranscript((current) => {
      if (current.nextCursor !== nextCursor) return current;
      return { messages: [...page.messages, ...current.messages], nextCursor: page.nextCursor };
    });
    setEarlierStatus("idle");
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinnedToBottomRef.current = distanceFromBottom <= 80;
  };

  useLayoutEffect(() => {
    if (!messages.length || scrollAnchorRef.current || !pinnedToBottomRef.current) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy, textReady]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const anchor = scrollAnchorRef.current;
    scrollAnchorRef.current = null;
    if (el && anchor && el.contains(anchor.element)) {
      el.scrollTop += anchor.element.getBoundingClientRect().top - anchor.top;
    }
  });

  const workspaceGeneration = useNoteStore((state) => state.generation);
  const draftKey = draftName ? `${workspaceGeneration}:${draftName}` : undefined;
  const [composer, setComposer] = useState({
    key: draftKey,
    value: draftKey ? composerDrafts.get(draftKey) ?? "" : initialPrompt ?? "",
  });
  const input = composer.key === draftKey
    ? composer.value
    : draftKey ? composerDrafts.get(draftKey) ?? "" : "";
  const setInput = (value: string) => {
    if (draftKey) {
      if (value) composerDrafts.set(draftKey, value);
      else composerDrafts.delete(draftKey);
    }
    setComposer({ key: draftKey, value });
  };
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  // older answers stored sources, newer ones record the notes the model found
  // or read through its tools, so fall back to that activity
  const latestAnswer = [...messages].reverse().find((m) => m.role === "assistant");
  const latestSources = latestAnswer?.sources?.length
    ? latestAnswer.sources
    : latestAnswer
      ? collectNoteActivity(latestAnswer.parts ?? [], latestAnswer.searchContext).map(({ id, title }) => ({ id, title }))
      : [];

  const previousSessionId = useRef(controlledSessionId);
  const clearInput = useEffectEvent(() => setInput(""));
  useEffect(() => {
    if (previousSessionId.current === controlledSessionId) return;
    previousSessionId.current = controlledSessionId;
    // a named draft belongs to one chat, which only gains its id here
    if (!draftKey) clearInput();
    pinnedToBottomRef.current = true;
    setEarlierStatus("idle");
  }, [controlledSessionId, draftKey]);

  const thinkingActive = thinkingMode !== "off";
  const thinkingLabel = thinkingActive ? t("Thinking on") : t("Thinking off");

  const text = input.trim();
  const inputLength = text.length;
  const inputTooLong = inputLength > CHAT_MESSAGE_MAX_CHARS;

  const warningId = useId();
  const lengthWarning = inputTooLong && (
    <p
      id={warningId}
      role="status"
      className="mt-1.5 text-center text-xs leading-relaxed text-error-700 dark:text-error-300"
    >
      {t("chat.message_too_long", {
        count: inputLength.toLocaleString(activeLocale),
        max: CHAT_MESSAGE_MAX_CHARS.toLocaleString(activeLocale),
      })}
    </p>
  );

  // ready before the first message is drawn, or it swaps in later without moving the page
  const needsMarkdown = busy || input.length > 0 || messages.length > 0;
  const holdPlaceForText = useEffectEvent(() => {
    if (!pinnedToBottomRef.current) holdScrollPosition();
    setTextReady(true);
  });
  useEffect(() => {
    if (needsMarkdown) void loadMarkdownRenderer().then(() => holdPlaceForText());
  }, [needsMarkdown]);

  const handleSend = () => {
    if (!text || composerDisabled || inputTooLong) return;
    ownsMessagesRef.current = true;

    // sending a message always re-pins the view to the bottom
    pinnedToBottomRef.current = true;

    setInput("");
    if (inputRef.current) {
      inputRef.current.style.height = "auto";
      inputRef.current.scrollTop = 0;
    }

    const history = messages
      .filter((m) => m.content.trim().length > 0)
      .map((m) => ({ role: m.role, content: m.content }));

    void send(text, history);
  };

  const preserveComposerFocus = (e: PointerEvent<HTMLButtonElement>) => {
    // Blurring on pointer-down can close the keyboard and move Send before
    // pointer-up. Keep focus until the normal click/submit has dispatched.
    if (e.button === 0 && document.activeElement === inputRef.current) {
      e.preventDefault();
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend();
    }
  };

  const earlierMessagesControl = nextCursor && sessionId && (!controlledSessionId || sessionId === controlledSessionId) && (
    <div className="flex items-center justify-center gap-2">
      {earlierStatus === "error" && (
        <span role="alert" className="text-xs text-error-700 dark:text-error-300">
          {t("chat.earlier_load_failed")}
        </span>
      )}
      <button
        type="button"
        onClick={() => void loadEarlierMessages()}
        disabled={earlierStatus === "loading"}
        className="min-h-11 rounded-radius-md px-2 text-xs font-medium text-accent hover:text-accent-hover disabled:opacity-60"
      >
        {earlierStatus === "loading" ? t("Loading...") : t("chat.load_earlier_messages")}
      </button>
    </div>
  );

  if (compact) {
    const composerLabel = placeholder ?? t("chat.ask_about_note");
    return (
      <div className={`flex flex-col h-full ${className}`}>
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto px-2.5 py-1.5 space-y-[5px]"
        >
          {earlierMessagesControl}
          {messages.map((m, index) => (
            <CompactMessageBubble
              key={m.renderKey ?? m.id}
              message={m}
              isStreaming={busy && index === messages.length - 1}
            />
          ))}

          {restoreError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 px-1 text-xs text-error-700 dark:text-error-300"
            >
              <span>{t("error.something_went_wrong")}</span>
              <button
                type="button"
                onClick={retryConversation}
                className="font-medium text-accent hover:text-accent-hover"
              >
                {t("Try again")}
              </button>
            </div>
          )}
          {error && (
            <p role="alert" className="text-xs text-error-700 dark:text-error-300 px-1">
              <AiError key={error} message={error} />
            </p>
          )}
          <div ref={bottomRef} />
        </div>

        <div className="flex-shrink-0 border-t border-border-subtle px-2 py-1.5">
          <div className="mb-1.5 flex items-center gap-1 px-0.5">
            <TogglePill
              dense
              active={useRag}
              onClick={toggleRag}
              icon={<DocumentTextIcon className="h-3 w-3" />}
              label={t("chat.use_notes_short")}
              tooltipTitle={t("chat.rag_title")}
              tooltipText={t("chat.rag_tooltip")}
            />
            <TogglePill
              dense
              active={thinkingActive}
              onClick={toggleThinking}
              icon={<span aria-hidden="true">◆</span>}
              label={thinkingLabel}
              tooltipTitle={t("chat.thinking_title")}
              tooltipText={t("chat.thinking_tooltip")}
              tooltipAlign="right"
            />
          </div>
          <div className="flex min-h-11 items-center gap-1.5 rounded-radius-xl border border-border-strong bg-input px-2.5 py-[5px] transition-colors focus-within:border-accent focus-within:ring-1 focus-within:ring-accent/25">
            <input
              ref={inputRef as React.RefObject<HTMLInputElement>}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              enterKeyHint="send"
              placeholder={composerLabel}
              aria-label={composerLabel}
              aria-invalid={inputTooLong || undefined}
              aria-describedby={inputTooLong ? warningId : undefined}
              disabled={composerFieldDisabled}
              className="min-w-0 flex-1 bg-transparent text-base leading-relaxed text-text-secondary placeholder:text-text-tertiary focus:outline-none disabled:opacity-50 lg:text-sm"
            />
            <button
              onPointerDown={preserveComposerFocus}
              onClick={handleSend}
              disabled={composerDisabled || !text || inputTooLong}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-radius-md bg-action text-on-action transition-colors hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-40 lg:h-9 lg:w-9"
              aria-label={t("Send message")}
            >
              <PaperAirplaneIcon className="h-4 w-4" />
            </button>
          </div>
          {lengthWarning}
        </div>
      </div>
    );
  }

  return (
    <div className={`flex h-full ${className}`}>
      <div className="flex min-w-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="mobile-dock-clearance flex-1 overflow-y-auto px-4 lg:px-10 py-3 obsidian-scrollbar"
        >
          <div
            className={`mx-auto flex w-full max-w-3xl flex-col space-y-2.5 ${
              messages.length === 0 ? "min-h-full justify-center pb-12" : ""
            }`}
          >
            {earlierMessagesControl}
            {controlledSessionId &&
            (!restored || sessionId !== controlledSessionId) &&
            (messages.length === 0 || sessionId !== controlledSessionId) ? (
              restoreError ? null : (
                <div
                  className="min-h-full flex-1 space-y-5 py-3"
                  role="status"
                  aria-label={t("Loading...")}
                >
                  <div aria-hidden="true" className="skeleton ml-auto h-10 w-2/5 rounded-radius-xl" />
                  <div aria-hidden="true" className="space-y-2.5">
                    <div className="skeleton h-3 w-4/5 rounded-radius-sm" />
                    <div className="skeleton h-3 w-3/4 rounded-radius-sm" />
                    <div className="skeleton h-3 w-1/2 rounded-radius-sm" />
                  </div>
                </div>
              )
            ) : messages.length === 0 ? (
              <ChatSplash
                onSelectPrompt={(prompt) => {
                  setInput(prompt);
                  requestAnimationFrame(() => inputRef.current?.focus());
                }}
              />
            ) : (
              messages.map((m, index) => (
                <FullMessageBubble
                  key={m.renderKey ?? m.id}
                  message={m}
                  sessionId={sessionId}
                  isStreaming={busy && index === messages.length - 1}
                />
              ))
            )}

            {error && (
              <div className="flex justify-center">
                <p role="alert" className="text-xs text-error-700 dark:text-error-300 bg-error-500/10 border border-error-500/20 px-3 py-2 rounded-radius-lg">
                  <AiError key={error} message={error} />
                </p>
              </div>
            )}

            {restoreError && (
              <div className="flex justify-center">
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-radius-lg border border-error-500/20 bg-error-500/10 px-3 py-2 text-xs text-error-700 dark:text-error-300"
                >
                  <span>{t("error.something_went_wrong")}</span>
                  <button
                    type="button"
                    onClick={retryConversation}
                    className="font-medium text-accent transition-colors hover:text-accent-hover"
                  >
                    {t("Try again")}
                  </button>
                </div>
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </div>

        {/* input area; the mobile dock sits below it, so it reserves the dock's height */}
        <div
          data-chat-composer
          className="flex-shrink-0 px-3 py-3 lg:px-10"
          style={{ paddingBottom: "max(0.75rem, var(--mobile-dock-space, var(--safe-bottom)))" }}
        >
          <div className="mx-auto max-w-3xl">
            {(selectedNotes.length > 0 || selectedFolders.length > 0 || (noteTitle && selectedNotes.length === 0)) && (
              <div className="flex flex-wrap items-center gap-1.5 mb-2 px-1">
                {noteTitle && selectedNotes.length === 0 && selectedFolders.length === 0 && (
                  <span className="flex items-center gap-1 px-2 py-1 rounded-full border border-border bg-surface text-xs text-text-secondary">
                    <DocumentTextIcon className="w-3 h-3 flex-shrink-0" />
                    <span className="truncate max-w-[150px]">{noteTitle}</span>
                  </span>
                )}
                {selectedNotes.map((note) => (
                  <span key={note.id} className="flex items-center gap-1 px-2 py-1 rounded-full border border-border bg-surface text-xs text-text-secondary">
                    <DocumentTextIcon className="w-3 h-3 flex-shrink-0" />
                    <span className="truncate max-w-[120px]">{note.title}</span>
                    {onRemoveNote && (
                      <button
                        onClick={() => onRemoveNote(note.id)}
                        className="touch-target-44 -mr-0.5 ml-0.5 rounded-full px-0.5 leading-4 opacity-60 transition-opacity hover:opacity-100"
                        aria-label={t("Remove {title}", { title: note.title })}
                        title={t("Remove {title}", { title: note.title })}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
                {selectedFolders.map((folder) => (
                  <span key={folder.id} className="flex items-center gap-1 px-2 py-1 rounded-full border border-border bg-surface text-xs text-text-secondary">
                    <FolderIcon className="w-3 h-3 flex-shrink-0" />
                    <span className="truncate max-w-[120px]">{folder.title}</span>
                    {onRemoveFolder && (
                      <button
                        onClick={() => onRemoveFolder(folder.id)}
                        className="touch-target-44 -mr-0.5 ml-0.5 rounded-full px-0.5 leading-4 opacity-60 transition-opacity hover:opacity-100"
                        aria-label={t("Remove {title}", { title: folder.title })}
                        title={t("Remove {title}", { title: folder.title })}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5 px-1">
              <TogglePill
                active={useRag}
                onClick={toggleRag}
                icon={<DocumentTextIcon className="h-3 w-3" />}
                label={t("chat.use_notes")}
                tooltipTitle={t("chat.rag_title")}
                tooltipText={t("chat.rag_tooltip")}
              />
              <TogglePill
                active={thinkingActive}
                onClick={toggleThinking}
                icon={<span aria-hidden="true">◆</span>}
                label={thinkingLabel}
                tooltipTitle={t("chat.thinking_title")}
                tooltipText={t("chat.thinking_tooltip")}
                tooltipAlign="right"
              />
            </div>
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                handleSend();
              }}
              className="flex items-end gap-1.5 rounded-radius-xl border border-border-strong bg-input py-1.5 pl-3.5 pr-1.5 transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-1 focus-within:ring-accent/25 lg:items-center lg:py-1.5"
            >
              <textarea
                ref={inputRef as React.RefObject<HTMLTextAreaElement>}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  e.target.style.height = "auto";
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 96)}px`;
                }}
                onKeyDown={handleKeyDown}
                enterKeyHint="send"
                placeholder={t("chat.ask_placeholder")}
                aria-label={t("chat.ask_placeholder")}
                aria-invalid={inputTooLong || undefined}
                aria-describedby={inputTooLong ? warningId : undefined}
                disabled={composerFieldDisabled}
                rows={1}
                className="min-h-11 max-h-24 min-w-0 flex-1 resize-none bg-transparent py-2 text-base leading-relaxed text-text placeholder:text-text-tertiary focus:outline-none disabled:opacity-50 lg:min-h-5 lg:py-0 lg:text-sm"
              />
              {busy ? (
                <button
                  type="button"
                  onClick={stopGenerating}
                  className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-radius-md border border-border bg-surface text-text transition-colors hover:bg-subtle lg:h-9 lg:w-9"
                  aria-label={t("Stop generating")}
                  title={t("Stop generating")}
                >
                  <StopCircleIcon
                    className="h-4 w-4"
                  />
                </button>
              ) : (
                <button
                  type="submit"
                  onPointerDown={preserveComposerFocus}
                  disabled={composerDisabled || !text || inputTooLong}
                  className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-radius-md bg-action text-on-action transition-colors hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-40 lg:h-9 lg:w-9"
                  aria-label={t("Send message")}
                >
                  <PaperAirplaneIcon className="h-4 w-4" />
                </button>
              )}
            </form>

            {lengthWarning}

            <p className="text-center text-xs leading-relaxed text-text-tertiary mt-1.5">
              {t("chat.disclaimer")}
            </p>
          </div>
        </div>
      </div>
      {!compact && latestSources.length > 0 && <ChatSourcePanel sources={latestSources} />}
    </div>
  );
};

export default ChatInterface;
