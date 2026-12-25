"use client";

import { useEffect, useState } from "react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import { fetchConversations, type Conversation } from "@/lib/chat/conversations";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useLayoutStore from "@/lib/notes/state/layout";
import { displayFileTitle } from "@/lib/notes/utils/file-spec";

/** The chats from the AI Chat page, each opening as its own side tab. */
export default function SidePanelPastChats({ onOpened, onClose }: {
  onOpened: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const openChat = useLayoutStore((s) => s.openChat);
  const [query, setQuery] = useState("");
  const [chats, setChats] = useState<Conversation[] | null>();

  useEffect(() => {
    let current = true;
    void fetchConversations().then((found) => {
      if (current) setChats(found);
    });
    return () => {
      current = false;
    };
  }, []);

  const typed = query.trim().toLocaleLowerCase();
  const shown = chats?.filter((chat) => chat.title.toLocaleLowerCase().includes(typed));

  const open = (chat: Conversation) => {
    const scope = chat.context?.scope;
    const notes = scope?.notes ?? [];
    const folders = scope?.folders ?? [];
    openChat({
      sessionId: chat.id,
      title: chat.title,
      notes: notes.length || folders.length || !chat.noteId
        ? notes
        : [{ id: chat.noteId, title: chat.noteTitle ?? t("Untitled") }],
      folders,
    });
    onOpened();
  };

  return (
    <div
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="flex items-center gap-1">
        <input
          autoFocus
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && shown?.[0]) open(shown[0]);
          }}
          aria-label={t("Search your chats")}
          placeholder={t("Search your chats")}
          className="min-h-11 min-w-0 flex-1 rounded-radius-md border border-border bg-background px-3 text-base text-text outline-none focus:border-accent md:text-sm"
        />
        <button
          type="button"
          onClick={onClose}
          aria-label={t("Close menu")}
          className="grid size-11 shrink-0 place-items-center rounded-radius-md text-text-secondary hover:bg-subtle hover:text-text"
        >
          <XMarkIcon className="size-5" aria-hidden="true" />
        </button>
      </div>
      {!shown?.length && (
        <p role={chats === null ? "alert" : "status"} className="px-3 py-2 text-sm text-text-secondary">
          {t(chats === undefined
            ? "Loading..."
            : chats === null
              ? "chat.history_load_failed"
              : typed ? "No matching chats" : "chat.no_conversations")}
        </p>
      )}
      <ul className="mt-1 max-h-[min(20rem,50dvh)] overflow-y-auto overscroll-contain">
        {shown?.map((chat) => (
          <li key={chat.id}>
            <button
              type="button"
              onClick={() => open(chat)}
              className="block min-h-11 w-full rounded-radius-md px-3 py-1.5 text-start text-sm text-text hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <span className="block truncate">{chat.title}</span>
              {chat.noteTitle && (
                <span className="block truncate text-xs text-text-tertiary">{displayFileTitle(chat.noteTitle)}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
