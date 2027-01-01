"use client";

import {
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
  useEffectEvent,
} from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Bars3BottomLeftIcon, PlusIcon } from "@heroicons/react/24/outline";
import ChatInterface from "@/components/chat/chat-interface";
import CourseScopeMenu from "@/components/chat/course-scope-menu";
import {
  ConversationHistory,
  type ConversationHistoryProps,
} from "@/components/chat/conversation-history";
import PrimaryNavigation from "@/components/navigation/primary-navigation";
import MobileAppHeader from "@/components/navigation/mobile-app-header";
import MobileDrawer from "@/components/navigation/mobile-drawer";
import MobileBottomNavigation from "@/components/navigation/mobile-bottom-navigation";
import useMediaQuery from "@/lib/hooks/use-media-query";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { buildChatSessionHref, buildNewChatHref } from "@/lib/chat/routes";
import {
  fetchConversations,
  type Conversation,
} from "@/lib/chat/conversations";
import type { ChatContextItem } from "@/lib/chat/types";
import useLayoutStore from "@/lib/notes/state/layout";
import { isRecord } from "@/lib/utils/is-record";

interface PendingChatNavigation {
  sessionId: string;
  href: string;
  originRouteSessionId: string | null;
}

export function shouldApplyPendingChatNavigation(
  pending: PendingChatNavigation | null,
  completedSessionId: string | null,
  currentRouteSessionId: string | null,
): boolean {
  return Boolean(
    pending &&
      pending.sessionId === completedSessionId &&
      pending.originRouteSessionId === currentRouteSessionId,
  );
}

function sortConversations(conversations: Conversation[]): Conversation[] {
  return [...conversations].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt,
  );
}

function scopeDetails(notes: ChatContextItem[], folders: ChatContextItem[]) {
  const only = notes.length === 1 && folders.length === 0 ? notes[0] : undefined;
  return { noteId: only?.id, noteTitle: only?.title, context: { scope: { notes, folders } } };
}

function routeScopeFrom(searchParams: URLSearchParams) {
  return {
    paramNoteIds: searchParams.getAll("noteId").filter(Boolean),
    paramNoteTitles: searchParams.getAll("noteTitle"),
    paramFolderIds: searchParams.getAll("folderId").filter(Boolean),
    paramFolderTitles: searchParams.getAll("folderTitle"),
  };
}

export default function ChatPageClient() {
  const { t } = useI18n();
  const router = useRouter();
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const params = useParams<{ sessionId?: string }>();
  const searchParams = useSearchParams();
  const routeSessionId =
    typeof params?.sessionId === "string" ? params.sessionId : null;

  const { paramNoteIds, paramNoteTitles, paramFolderIds, paramFolderTitles } =
    routeScopeFrom(searchParams);
  const paramNoteId = paramNoteIds[0] ?? undefined;
  const paramNoteTitle = paramNoteTitles[0] ?? undefined;
  const paramFolderId = paramFolderIds[0] ?? undefined;
  const paramFolderTitle = paramFolderTitles[0] ?? undefined;
  const hasRouteScope = paramNoteIds.length > 0 || paramFolderIds.length > 0;

  const routeSessionIdRef = useRef<string | null>(routeSessionId);
  // async navigation handlers compare against the latest route
  useLayoutEffect(() => {
    routeSessionIdRef.current = routeSessionId;
  });
  const pendingNavRef = useRef<PendingChatNavigation | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(routeSessionId);
  const [loadState, setLoadState] = useState<ConversationHistoryProps["loadState"]>("loading");
  const sessionRequest = useRef(0);
  const [mountKey, setMountKey] = useState(0);
  const [selectedNotes, setSelectedNotes] = useState<ChatContextItem[]>([]);
  const [selectedFolders, setSelectedFolders] = useState<ChatContextItem[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);

  const activeConv = conversations.find((c) => c.id === activeId);

  useEffect(() => {
    setActiveId(routeSessionId);
    const pending = pendingNavRef.current;
    if (
      pending &&
      routeSessionId !== pending.originRouteSessionId &&
      routeSessionId !== pending.sessionId
    ) {
      pendingNavRef.current = null;
    }
  }, [routeSessionId]);

  // keyed on searchParams, which only changes with the URL; arrays derived
  // above are rebuilt each render and would loop this effect
  useEffect(() => {
    const scope = routeScopeFrom(searchParams);
    const notes: ChatContextItem[] = scope.paramNoteIds.map((id, i) => ({
      id,
      title: scope.paramNoteTitles[i] || t("Untitled"),
    }));
    const folders: ChatContextItem[] = scope.paramFolderIds.map((id, i) => ({
      id,
      title: scope.paramFolderTitles[i] || t("Folder"),
    }));
    setSelectedNotes(notes);
    setSelectedFolders(folders);
  }, [searchParams, t]);

  useEffect(() => {
    if (!activeId || hasRouteScope || !activeConv?.context?.scope) return;
    setSelectedNotes(activeConv.context.scope.notes ?? []);
    setSelectedFolders(activeConv.context.scope.folders ?? []);
  }, [activeConv, activeId, hasRouteScope]);

  const routeContext = {
    noteId: paramNoteId,
    noteTitle: paramNoteTitle,
    folderId: paramFolderId,
    folderTitle: paramFolderTitle,
  };
  const draftRouteContext = { ...routeContext, selectedNotes, selectedFolders };
  const draftHref = buildNewChatHref(draftRouteContext);

  const changeScope = (notes: ChatContextItem[], folders: ChatContextItem[]) => {
    setSelectedNotes(notes);
    setSelectedFolders(folders);
    const nextContext = { ...routeContext, selectedNotes: notes, selectedFolders: folders };
    if (activeId) {
      setConversations((prev) => prev.map((conversation) =>
        conversation.id === activeId
          ? { ...conversation, ...scopeDetails(notes, folders) }
          : conversation,
      ));
    }
    router.replace(activeId
      ? buildChatSessionHref(activeId, nextContext)
      : buildNewChatHref(nextContext));
  };

  const loadSessions = async () => {
    const request = ++sessionRequest.current;
    setLoadState("loading");
    const sessions = await fetchConversations();
    if (request !== sessionRequest.current) return;
    if (sessions) setConversations(sessions);
    setLoadState(sessions === null ? "failed" : "loaded");
  };

  const loadSessionsOnMount = useEffectEvent(() => void loadSessions());
  useEffect(() => {
    loadSessionsOnMount();
  }, []);

  const newConversation = () => {
    pendingNavRef.current = null;
    setHistoryOpen(false);
    if (!routeSessionId) setMountKey((prev) => prev + 1);
    setActiveId(null);
    router.push(draftHref);
  };

  const scope = scopeDetails(selectedNotes, selectedFolders);
  const handleSessionCreated = (sessionId: string, title: string) => {
    setConversations((prev) => {
      if (prev.some((c) => c.id === sessionId)) return prev;
      return [
        {
          id: sessionId,
          title,
          ...scope,
          noteId: scope.noteId ?? paramNoteId,
          noteTitle: scope.noteId ? scope.noteTitle : paramNoteTitle,
          messageCount: 1,
          createdAt: Date.now(),
          pinned: false,
        },
        ...prev,
      ];
    });
    setActiveId(sessionId);
    // Publish the permanent URL once the first reply has settled.
    pendingNavRef.current = {
      sessionId,
      href: buildChatSessionHref(sessionId, draftRouteContext),
      originRouteSessionId: routeSessionIdRef.current,
    };
  };

  const handleStreamComplete = (completedSessionId: string | null) => {
    void loadSessions();
    const pending = pendingNavRef.current;
    if (
      pending &&
      shouldApplyPendingChatNavigation(
        pending,
        completedSessionId,
        routeSessionIdRef.current,
      )
    ) {
      router.replace(pending.href);
      pendingNavRef.current = null;
    } else if (pending?.sessionId === completedSessionId) {
      pendingNavRef.current = null;
    }
  };

  const deleteConversation = async (id: string) => {
    const res = await fetch(`/api/chat/sessions/${id}`, { method: "DELETE" });
    if (!res.ok) return;
    useLayoutStore.getState().closeChat(id);
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeId === id) {
      setHistoryOpen(false);
      if (!routeSessionId) setMountKey((prev) => prev + 1);
      setActiveId(null);
      router.replace(draftHref);
    }
  };

  const updateConversation = async (
    id: string,
    changes: { title?: string; pinned?: boolean },
  ): Promise<boolean> => {
    const res = await fetch(`/api/chat/sessions/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(changes),
    });
    if (!res.ok) return false;
    const updated: unknown = await res.json();
    const saved = isRecord(updated) ? updated : {};
    if (changes.title) useLayoutStore.getState().renameChat(id, changes.title);
    setConversations((prev) => sortConversations(prev.map((conversation) =>
      conversation.id === id
        ? {
            ...conversation,
            title: typeof saved.title === "string" ? saved.title : conversation.title,
            pinned: typeof saved.pinned === "boolean" ? saved.pinned : conversation.pinned,
          }
        : conversation,
    )));
    return true;
  };

  const contextPrefix =
    selectedFolders.length > 0
      ? t(
          selectedFolders.length === 1 ? "{count} folder" : "{count} folders",
          { count: selectedFolders.length },
        )
      : selectedNotes.length > 0
        ? t(
            selectedNotes.length === 1 ? "{count} file" : "{count} files",
            { count: selectedNotes.length },
          )
        : paramFolderId
          ? t('Folder: "{title}"', { title: paramFolderTitle })
          : paramNoteTitle
            ? t('Note: "{title}"', { title: paramNoteTitle })
            : null;

  const conversationTitle =
    activeConv?.title ??
    (contextPrefix
      ? t("chat.about_context", { context: contextPrefix })
      : t("chat.new_conversation"));

  const selectConversation = (id: string) => {
    pendingNavRef.current = null;
    setHistoryOpen(false);
    if (id === routeSessionId) return;
    setActiveId(id);
  };

  const scopeMenu = (
    <CourseScopeMenu current={selectedFolders.length === 1 ? selectedFolders[0] : undefined} />
  );

  const historyProps: ConversationHistoryProps = {
    conversations,
    activeId,
    loadState,
    onRetry: () => void loadSessions(),
    t,
    onNewConversation: newConversation,
    onSelectConversation: selectConversation,
    onDeleteConversation: (id) => void deleteConversation(id),
    onRenameConversation: (id, title) => updateConversation(id, { title }),
    onTogglePinned: (id, pinned) => updateConversation(id, { pinned }),
  };

  return (
    <div className="flex h-app w-full flex-col overflow-hidden bg-app-page text-text">
      <MobileAppHeader
        leading={
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="-ml-2 flex h-11 w-11 items-center justify-center rounded-radius-md text-text transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            aria-label={t("Chat history")}
          >
            <Bars3BottomLeftIcon className="h-5 w-5" aria-hidden="true" />
          </button>
        }
        title={t("AI Chat")}
        subtitle={conversationTitle}
        actions={
          <button
            type="button"
            onClick={newConversation}
            className="flex h-11 w-11 items-center justify-center rounded-radius-md text-text transition-colors hover:bg-subtle"
            aria-label={t("chat.new_conversation")}
          >
            <PlusIcon className="h-5 w-5" aria-hidden="true" />
          </button>
        }
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {isDesktop === true && (
          <div className="w-64 shrink-0 border-r border-border">
            <PrimaryNavigation variant="sidebar">
              <div className="-mx-3 flex min-h-0 flex-1 flex-col overflow-hidden">
                <ConversationHistory {...historyProps} />
              </div>
            </PrimaryNavigation>
          </div>
        )}

        <main className="flex min-w-0 flex-1 flex-col">
          <header className="glass-panel hidden h-14 shrink-0 items-center gap-3 border-b border-border-subtle px-5 lg:flex">
            <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-text">
              {conversationTitle}
            </h1>
            {isDesktop !== false && scopeMenu}
          </header>
          {isDesktop === false && (
            <div className="flex shrink-0 items-center border-b border-border-subtle px-3 py-2 lg:hidden">
              {scopeMenu}
            </div>
          )}

          <ChatInterface
            key={mountKey}
            sessionId={routeSessionId ?? undefined}
            noteId={scope.noteId ?? (activeId ? undefined : paramNoteId)}
            noteTitle={scope.noteId ? scope.noteTitle : activeId ? undefined : paramNoteTitle}
            selectedNotes={selectedNotes}
            selectedFolders={selectedFolders}
            initialPrompt={routeSessionId ? undefined : searchParams.get("q") ?? undefined}
            onSessionCreated={handleSessionCreated}
            onStreamComplete={handleStreamComplete}
            onRemoveNote={(id) => changeScope(selectedNotes.filter((note) => note.id !== id), selectedFolders)}
            onRemoveFolder={(id) => changeScope(selectedNotes, selectedFolders.filter((folder) => folder.id !== id))}
            className="min-h-0 flex-1"
          />
        </main>
      </div>

      {isDesktop === false && (
        <MobileDrawer
          open={historyOpen}
          onClose={() => setHistoryOpen(false)}
          title={t("chat.title")}
          side="left"
          className="lg:hidden"
        >
          <ConversationHistory {...historyProps} />
        </MobileDrawer>
      )}
      <MobileBottomNavigation />
    </div>
  );
}
