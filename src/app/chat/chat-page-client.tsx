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
import { forgetSidebarChatSession } from "@/lib/chat/sidebar-session";
import { isRecord } from "@/lib/utils/is-record";

interface Conversation {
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

interface ContextItem {
  id: string;
  title: string;
}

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

function sortConversations(conversations: Conversation[]): Conversation[] {
  return [...conversations].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt,
  );
}

function routeScopeFrom(searchParams: URLSearchParams) {
  return {
    paramNoteIds: searchParams.getAll("noteId").filter(Boolean),
    paramNoteTitles: searchParams.getAll("noteTitle"),
    paramFolderIds: searchParams.getAll("folderId").filter(Boolean),
    paramFolderTitles: searchParams.getAll("folderTitle"),
  };
}

async function fetchConversations(): Promise<Conversation[] | null> {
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
  const [selectedNotes, setSelectedNotes] = useState<ContextItem[]>([]);
  const [selectedFolders, setSelectedFolders] = useState<ContextItem[]>([]);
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
    const notes: ContextItem[] = scope.paramNoteIds.map((id, i) => ({
      id,
      title: scope.paramNoteTitles[i] || t("Untitled"),
    }));
    const folders: ContextItem[] = scope.paramFolderIds.map((id, i) => ({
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

  const draftRouteContext = {
    noteId: paramNoteId,
    noteTitle: paramNoteTitle,
    folderId: paramFolderId,
    folderTitle: paramFolderTitle,
    selectedNotes,
    selectedFolders,
  };

  const draftHref = buildNewChatHref(draftRouteContext);

  const syncScopeUrl = (nextNotes: ContextItem[], nextFolders: ContextItem[]) => {
    const nextContext = {
      noteId: paramNoteId,
      noteTitle: paramNoteTitle,
      folderId: paramFolderId,
      folderTitle: paramFolderTitle,
      selectedNotes: nextNotes,
      selectedFolders: nextFolders,
    };

    const href = activeId
      ? buildChatSessionHref(activeId, nextContext)
      : buildNewChatHref(nextContext);

    if (activeId) {
      setConversations((prev) =>
        prev.map((conversation) =>
          conversation.id === activeId
            ? {
                ...conversation,
                noteId:
                  nextNotes.length === 1 && nextFolders.length === 0
                    ? nextNotes[0].id
                    : undefined,
                noteTitle:
                  nextNotes.length === 1 && nextFolders.length === 0
                    ? nextNotes[0].title
                    : undefined,
                context: {
                  scope: {
                    notes: nextNotes,
                    folders: nextFolders,
                  },
                },
              }
            : conversation,
        ),
      );
    }

    router.replace(href);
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

  const clearContextAndStartNewChat = () => {
    pendingNavRef.current = null;
    if (!routeSessionId) setMountKey((prev) => prev + 1);
    setSelectedNotes([]);
    setSelectedFolders([]);
    setActiveId(null);
    router.push("/chat");
  };

  const handleSessionCreated = (sessionId: string, title: string) => {
    setConversations((prev) => {
      if (prev.some((c) => c.id === sessionId)) return prev;
      return [
        {
          id: sessionId,
          title,
          noteId:
            selectedNotes.length === 1 && selectedFolders.length === 0
              ? selectedNotes[0].id
              : paramNoteId,
          noteTitle:
            selectedNotes.length === 1 && selectedFolders.length === 0
              ? selectedNotes[0].title
              : paramNoteTitle,
          context: {
            scope: {
              notes: selectedNotes,
              folders: selectedFolders,
            },
          },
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
    forgetSidebarChatSession(id);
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
    setConversations((prev) =>
      sortConversations(
        prev.map((conversation) =>
          conversation.id === id
            ? {
                ...conversation,
                title:
                  isRecord(updated) && typeof updated.title === "string"
                    ? updated.title
                    : conversation.title,
                pinned:
                  isRecord(updated) && typeof updated.pinned === "boolean"
                    ? updated.pinned
                    : conversation.pinned,
              }
            : conversation,
        ),
      ),
    );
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

  const removeSelectedNote = (id: string) => {
    const nextNotes = selectedNotes.filter((note) => note.id !== id);
    setSelectedNotes(nextNotes);
    syncScopeUrl(nextNotes, selectedFolders);
  };

  const removeSelectedFolder = (id: string) => {
    const nextFolders = selectedFolders.filter((folder) => folder.id !== id);
    setSelectedFolders(nextFolders);
    syncScopeUrl(selectedNotes, nextFolders);
  };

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

  const historyProps: Omit<ConversationHistoryProps, "showHeader"> = {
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
    onDismiss: () => setHistoryOpen(false),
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
                <ConversationHistory {...historyProps} showHeader={false} />
              </div>
            </PrimaryNavigation>
          </div>
        )}

        <main className="flex min-w-0 flex-1 flex-col">
          <header className="glass-panel hidden min-h-[56px] flex-shrink-0 items-center gap-3 border-b border-border-subtle px-6 lg:flex">
            <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-text">
              {conversationTitle}
            </h1>
            {isDesktop !== false && (
              <CourseScopeMenu current={selectedFolders.length === 1 ? selectedFolders[0] : undefined} />
            )}
          </header>
          {isDesktop === false && (
            <div className="flex shrink-0 items-center border-b border-border-subtle px-3 py-2 lg:hidden">
              <CourseScopeMenu current={selectedFolders.length === 1 ? selectedFolders[0] : undefined} />
            </div>
          )}

          <ChatInterface
            key={mountKey}
            sessionId={routeSessionId ?? undefined}
            noteId={
              selectedNotes.length === 1 && selectedFolders.length === 0
                ? selectedNotes[0].id
                : !activeId
                  ? paramNoteId
                  : undefined
            }
            noteTitle={
              selectedNotes.length === 1 && selectedFolders.length === 0
                ? selectedNotes[0].title
                : !activeId
                  ? paramNoteTitle
                  : undefined
            }
            selectedNotes={selectedNotes}
            selectedFolders={selectedFolders}
            initialPrompt={routeSessionId ? undefined : searchParams.get("q") ?? undefined}
            onSessionCreated={handleSessionCreated}
            onClearContext={clearContextAndStartNewChat}
            onStreamComplete={handleStreamComplete}
            onRemoveNote={removeSelectedNote}
            onRemoveFolder={removeSelectedFolder}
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
          <ConversationHistory {...historyProps} showHeader={false} />
        </MobileDrawer>
      )}
      <MobileBottomNavigation />
    </div>
  );
}
