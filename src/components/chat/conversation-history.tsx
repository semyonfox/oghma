"use client";

import { type ReactNode, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronDownIcon,
  PencilSquareIcon,
  PlusIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { dateLocale } from "@/lib/i18n/date-locale";

export interface ConversationHistoryConversation {
  id: string;
  title: string;
  createdAt: number;
  pinned: boolean;
}

export interface ConversationHistoryProps {
  conversations: ConversationHistoryConversation[];
  activeId: string | null;
  loadState: "loading" | "loaded" | "failed";
  onRetry: () => void;
  t: (key: string, params?: Record<string, unknown>) => string;
  onNewConversation: () => void;
  onSelectConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onRenameConversation: (id: string, title: string) => Promise<boolean>;
  onTogglePinned: (id: string, pinned: boolean) => Promise<boolean>;
}

function PushPinIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className={className}
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="m8 3 1.5 2v5L7 13v1h10v-1l-2.5-3V5L16 3H8Zm4 11v7"
      />
    </svg>
  );
}

function RowAction({ label, className = "hover:text-text-secondary", onClick, children }: {
  label: string;
  className?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-11 w-11 items-center justify-center rounded-radius-sm text-text-tertiary lg:h-7 lg:w-7 ${className}`}
      title={label}
      aria-label={label}
    >
      {children}
    </button>
  );
}

function relativeDate(
  ms: number,
  locale: string,
  t: (key: string, params?: Record<string, unknown>) => string,
): string {
  const diff = Date.now() - ms;
  const m = Math.floor(diff / 60_000);
  if (m < 1) return t("just now");
  if (m < 60) return t("{count}m ago", { count: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t("{count}h ago", { count: h });
  const d = Math.floor(h / 24);
  if (d < 7) return t("{count}d ago", { count: d });
  return new Date(ms).toLocaleDateString(dateLocale(locale), {
    month: "short",
    day: "numeric",
  });
}

export function ConversationHistory({
  conversations,
  activeId,
  loadState,
  onRetry,
  t,
  onNewConversation,
  onSelectConversation,
  onDeleteConversation,
  onRenameConversation,
  onTogglePinned,
}: ConversationHistoryProps) {
  const { activeLocale } = useI18n();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const cancelRenameRef = useRef(false);
  const pinnedConversations = conversations.filter(
    (conversation) => conversation.pinned,
  );
  const recentConversations = conversations.filter(
    (conversation) => !conversation.pinned,
  );

  const beginRename = (conversation: ConversationHistoryConversation) => {
    cancelRenameRef.current = false;
    setEditingId(conversation.id);
    setEditTitle(conversation.title);
  };

  const finishRename = async () => {
    if (!editingId) return;
    const title = editTitle.trim();
    const original = conversations.find(({ id }) => id === editingId);
    if (!title || original?.title === title || await onRenameConversation(editingId, title)) {
      setEditingId(null);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden glass-panel">
      <div className="px-2 pb-2 pt-2.5">
        <button
          type="button"
          onClick={onNewConversation}
          className="flex h-11 w-full items-center gap-2 rounded-radius-md border border-border bg-surface px-3 text-sm font-medium text-text transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 lg:h-9"
        >
          <PlusIcon className="h-4 w-4" />
          {t("chat.new_conversation")}
        </button>
      </div>

      <nav className="flex min-h-0 flex-1 flex-col overflow-hidden pb-3 pt-1">
        {loadState === "loading" && conversations.length === 0 && (
          <div role="status" aria-label={t("Loading...")} className="px-1.5">
            {[70, 85, 61].map((width) => (
              <div key={width} aria-hidden="true" className="flex min-h-11 items-center px-2 lg:min-h-7">
                <span className="skeleton h-3 rounded-radius-sm" style={{ width: `${width}%` }} />
              </div>
            ))}
          </div>
        )}
        {[
          { label: "Pinned", items: pinnedConversations },
          { label: "Recent", items: recentConversations },
        ].map((section) => {
          if (section.items.length === 0) return null;

          const isPinned = section.label === "Pinned";
          const hasBothSections =
            pinnedConversations.length > 0 && recentConversations.length > 0;
          const sectionOpen = !isPinned || pinnedOpen;

          return (
            <section
              key={section.label}
              className={`flex min-h-0 flex-col ${isPinned ? (hasBothSections ? (pinnedOpen ? "max-h-[35%] shrink-0 border-b border-border-subtle/70 pb-2" : "shrink-0 border-b border-border-subtle/70 pb-1") : pinnedOpen ? "flex-1" : "shrink-0") : "flex-1 pt-1"}`}
            >
              {isPinned ? (
                <h3 className="shrink-0 px-1.5">
                  <button
                    type="button"
                    onClick={() => setPinnedOpen((open) => !open)}
                    className="flex min-h-11 w-full items-center rounded-radius-sm px-2 text-[11px] font-medium uppercase tracking-wider text-text-tertiary transition-colors hover:bg-subtle hover:text-text-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent/40 lg:min-h-0 lg:h-7 "
                    aria-expanded={pinnedOpen}
                    aria-controls="pinned-conversations"
                  >
                    <span className="flex-1 text-left">{t("Pinned")}</span>
                    <span className="mr-1 font-mono tabular-nums text-text-tertiary">
                      {pinnedConversations.length}
                    </span>
                    <ChevronDownIcon
                      className={`h-3 w-3 transition-transform ${pinnedOpen ? "rotate-180" : ""}`}
                      aria-hidden="true"
                    />
                  </button>
                </h3>
              ) : (
                hasBothSections && (
                  <h3 className="flex h-7 shrink-0 items-center px-3.5 text-[11px] font-medium uppercase tracking-wider text-text-tertiary">
                    {t("Recent")}
                  </h3>
                )
              )}
              {sectionOpen && (
                <div
                  id={isPinned ? "pinned-conversations" : undefined}
                  className="obsidian-scrollbar min-h-0 flex-1 space-y-0 overflow-y-auto overscroll-contain px-1.5"
                >
                  {section.items.map((conv) => (
                    <div
                      key={conv.id}
                      className={`group relative min-h-11 overflow-hidden rounded-radius-sm text-xs transition-colors lg:min-h-7 ${conv.id === activeId ? "atlas-raised font-medium text-text" : "text-text-secondary hover:bg-subtle hover:text-text"} focus-within:ring-1 focus-within:ring-inset focus-within:ring-accent/30`}
                    >
                      {editingId === conv.id ? (
                        <form
                          className="flex min-h-11 items-center gap-1 px-1.5 lg:min-h-7"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void finishRename();
                          }}
                        >
                          <input
                            value={editTitle}
                            onChange={(event) =>
                              setEditTitle(event.target.value)
                            }
                            onKeyDown={(event) => {
                              if (event.key === "Escape") {
                                event.preventDefault();
                                cancelRenameRef.current = true;
                                setEditingId(null);
                              }
                            }}
                            onBlur={() => {
                              if (cancelRenameRef.current) {
                                cancelRenameRef.current = false;
                                return;
                              }
                              void finishRename();
                            }}
                            className="h-11 min-w-0 flex-1 rounded-radius-sm border border-accent bg-input px-2 text-base text-text outline-none ring-1 ring-accent/25 lg:h-8 lg:text-sm"
                            aria-label={t("Rename")}
                            autoFocus
                          />
                        </form>
                      ) : (
                        <Link
                          href={`/chat/${conv.id}`}
                          // a chat loads after the click either way, so a long list only added requests
                          prefetch={false}
                          onClick={() => onSelectConversation(conv.id)}
                          className="flex min-h-11 w-full items-center gap-1.5 px-2.5 pr-36 text-left transition-[padding] duration-150 focus-visible:outline-none lg:min-h-7 lg:pr-[4.75rem] lg:group-hover:pr-28 lg:group-focus-within:pr-28"
                          aria-current={
                            conv.id === activeId ? "page" : undefined
                          }
                        >
                          {conv.pinned && (
                            <PushPinIcon className="h-3 w-3 shrink-0 text-text-tertiary" />
                          )}
                          <span className="min-w-0 flex-1 truncate text-sm font-medium lg:font-normal">
                            {conv.title}
                          </span>
                        </Link>
                      )}
                      {editingId !== conv.id && (
                        <div className="pointer-events-none absolute inset-y-0 right-0 hidden w-[4.5rem] items-center justify-end pr-2 lg:flex">
                          <span
                            className="shrink-0 whitespace-nowrap text-right font-mono text-[11px] text-text-tertiary transition-opacity duration-150 group-hover:opacity-0 group-focus-within:opacity-0"
                            suppressHydrationWarning
                          >
                            {relativeDate(conv.createdAt, activeLocale, t)}
                          </span>
                        </div>
                      )}
                      {editingId !== conv.id && (
                        <div className="absolute inset-y-0 right-0 flex items-center gap-0.5 px-1 opacity-100 transition-opacity lg:pointer-events-none lg:opacity-0 lg:group-hover:pointer-events-auto lg:group-hover:opacity-100 lg:group-focus-within:pointer-events-auto lg:group-focus-within:opacity-100">
                          <RowAction
                            label={t(conv.pinned ? "Unpin" : "Pin to favorites")}
                            className="hover:text-accent"
                            onClick={() => void onTogglePinned(conv.id, !conv.pinned)}
                          >
                            <PushPinIcon className={`h-3.5 w-3.5 ${conv.pinned ? "text-accent" : ""}`} />
                          </RowAction>
                          <RowAction label={t("Rename")} onClick={() => beginRename(conv)}>
                            <PencilSquareIcon className="h-3.5 w-3.5" />
                          </RowAction>
                          <RowAction
                            label={t("chat.delete_conversation")}
                            className="hover:text-error-600 dark:hover:text-error-400"
                            onClick={() => onDeleteConversation(conv.id)}
                          >
                            <TrashIcon className="h-3.5 w-3.5" />
                          </RowAction>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
        {loadState === "failed" && (
          <div className="shrink-0 px-3 py-2 text-center text-xs text-text-secondary">
            <p role="alert">{t("chat.history_load_failed")}</p>
            <button
              type="button"
              onClick={onRetry}
              className="min-h-11 px-3 font-medium text-text underline"
            >
              {t("Retry")}
            </button>
          </div>
        )}
        {loadState === "loaded" && conversations.length === 0 && (
          <p className="py-4 text-center text-xs text-text-tertiary">
            {t("chat.no_conversations")}
          </p>
        )}
      </nav>
    </div>
  );
}
