"use client";

import ChatInterface from "@/components/chat/chat-interface";
import { buildChatSessionHref, buildNewChatHref } from "@/lib/chat/routes";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useLayoutStore, { type SideChat } from "@/lib/notes/state/layout";
import { displayFileTitle } from "@/lib/notes/utils/file-spec";

/** One chat in a side tab. It keeps the note its first question was about. */
export default function SidePanelChat({ chat }: { chat: SideChat }) {
  const { t } = useI18n();
  const mainFile = useLayoutStore((s) => s.paneA);
  const startChat = useLayoutStore((s) => s.startChat);
  const openRightPanelTab = useLayoutStore((s) => s.setRightPanelTab);
  const mainNote = mainFile.fileId
    ? { id: mainFile.fileId, title: mainFile.title ?? t("Untitled") }
    : null;
  const notes = chat.sessionId ? chat.notes : mainNote ? [mainNote] : [];
  const { folders } = chat;
  const only = notes.length === 1 && !folders.length ? notes[0] : undefined;
  const aboutMain = !!only && only.id === mainNote?.id;

  if (!chat.sessionId && !mainNote) {
    return (
      <div className="flex flex-col items-center gap-2 p-4 text-center text-xs text-text-tertiary">
        <p>{t("Select a note to start chatting with AI.")}</p>
        <a href="/chat" className="hover:text-text-secondary">{t("Open AI chat")}</a>
      </div>
    );
  }

  const about = !chat.sessionId
    ? t("Asking about this note")
    : only
      ? t('Note: "{title}"', { title: displayFileTitle(only.title) })
      : folders.length === 1 && !notes.length
        ? t('Folder: "{title}"', { title: folders[0].title })
        : [
            folders.length && t(folders.length === 1 ? "{count} folder" : "{count} folders", { count: folders.length }),
            notes.length && t(notes.length === 1 ? "{count} file" : "{count} files", { count: notes.length }),
          ].filter(Boolean).join(", ");
  const scope = { selectedNotes: notes, selectedFolders: folders };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-3 px-4 pb-2 pt-3 text-xs">
        <p className="min-w-0 flex-1 truncate text-text-secondary" title={only?.title ?? about}>{about}</p>
        {mainNote && !aboutMain && (
          <button
            type="button"
            onClick={() => openRightPanelTab("ai")}
            className="shrink-0 text-accent underline underline-offset-2 transition-colors hover:text-accent-hover"
          >
            {t("Ask about this note")}
          </button>
        )}
        <a
          href={chat.sessionId ? buildChatSessionHref(chat.sessionId, scope) : buildNewChatHref(scope)}
          className="shrink-0 text-accent underline underline-offset-2 transition-colors hover:text-accent-hover"
          title={t("Open full chat")}
        >
          {t("Open AI chat")}
        </a>
      </div>
      <ChatInterface
        compact
        draftName={chat.id}
        placeholder={t(aboutMain ? "chat.ask_about_note" : "chat.ask_placeholder")}
        sessionId={chat.sessionId}
        noteId={only?.id}
        noteTitle={only?.title}
        {...scope}
        onSessionCreated={(sessionId, title) => startChat(chat.id, { sessionId, title, notes, folders })}
        className="min-h-0 flex-1"
      />
    </div>
  );
}
