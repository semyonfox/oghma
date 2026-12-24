"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  ArrowsPointingInIcon,
  ArrowsPointingOutIcon,
  ClipboardDocumentCheckIcon,
  DocumentIcon,
  DocumentTextIcon,
  FilmIcon,
  InformationCircleIcon,
  PhotoIcon,
  SparklesIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import useLayoutStore, { type FileSpec, type RightPanelTab } from "@/lib/notes/state/layout";
import useNoteTreeStore from "@/lib/notes/state/tree";
import useSaveIndicatorStore, { saveIndicatorKey } from "@/lib/notes/state/save-indicator";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { FILE_DRAG_MIME, parseFileDragPayload } from "@/lib/notes/utils/file-spec";
import { placeDroppedFile } from "@/lib/notes/utils/open-linked-file";
import {
  readSidebarChatSession,
  rememberSidebarChatSession,
} from "@/lib/chat/sidebar-session";
import { buildChatSessionHref, buildNewChatHref } from "@/lib/chat/routes";
import NoteDetails from "./note-details";

const ChatInterface = dynamic(
  () => import("@/components/chat/chat-interface"),
  { ssr: false }
);
const TodoTab = dynamic(
  () => import("@/components/notes/todo-tab"),
  { ssr: false }
);
const EditorPane = dynamic(() => import("@/components/editor/editor-pane"));

const TOOL_TABS = ["ai", "meta", "tasks"] as const satisfies readonly RightPanelTab[];
const TOOL_ICONS = {
  ai: SparklesIcon,
  meta: InformationCircleIcon,
  tasks: ClipboardDocumentCheckIcon,
};
const FILE_ICONS = {
  note: DocumentTextIcon,
  pdf: DocumentIcon,
  image: PhotoIcon,
  video: FilmIcon,
  text: DocumentTextIcon,
  attachment: DocumentIcon,
};
// a hidden viewer keeps its place, but each one costs memory
const MAX_LIVE_VIEWERS = 3;

function NoteSidebarChat({
  noteId,
  noteTitle,
}: {
  noteId: string;
  noteTitle?: string;
}) {
  const { t } = useI18n();
  const [sessionId, setSessionId] = useState<string>();

  useEffect(() => {
    setSessionId(readSidebarChatSession(noteId));
  }, [noteId]);

  const routeContext = { noteId, noteTitle };
  const fullChatHref = sessionId
    ? buildChatSessionHref(sessionId, routeContext)
    : buildNewChatHref(routeContext);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-shrink-0 items-center justify-between gap-2 px-4 pb-2 pt-3">
        <p className="truncate text-xs text-text-secondary" title={noteTitle || t("Untitled")}>
          {t("Asking about this note")}
        </p>
        <a
          href={fullChatHref}
          className="flex shrink-0 items-center gap-1 text-xs text-accent underline underline-offset-2 transition-colors hover:text-accent-hover"
          title={t("Open full chat")}
        >
          {t("Open AI chat")}
        </a>
      </div>
      <ChatInterface
        compact
        sessionId={sessionId}
        noteId={noteId}
        noteTitle={noteTitle}
        onSessionCreated={(newSessionId) => {
          rememberSidebarChatSession(noteId, newSessionId);
          setSessionId(newSessionId);
        }}
        className="min-h-0 flex-1"
      />
    </div>
  );
}

// hidden views keep their size, so scroll positions and PDF pages survive
function SideView({ id, tabId, active, children }: {
  id: string;
  tabId: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      role="tabpanel"
      aria-labelledby={tabId}
      inert={!active}
      className={`absolute inset-0 flex min-h-0 flex-col ${active ? "" : "invisible"}`}
    >
      {children}
    </div>
  );
}

function SideFileTab({ file, active, onShow, onClose }: {
  file: FileSpec;
  active: boolean;
  onShow: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const liveTitle = useNoteTreeStore((s) => s.tree.items[file.fileId]?.data?.title);
  const unsaved = useSaveIndicatorStore((s) => {
    const state = s.files[saveIndicatorKey(file.fileId, file.draftOwner ?? "B")]?.state;
    return state === "dirty" || state === "error";
  });
  const title = liveTitle || file.title || t("Untitled");
  const Icon = FILE_ICONS[file.fileType];

  return (
    <div
      role="presentation"
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(FILE_DRAG_MIME, JSON.stringify({ file, sourcePane: "B" }));
      }}
      onAuxClick={(event) => {
        if (event.button === 1) onClose();
      }}
      className={`group relative flex max-w-48 flex-[0_1_auto] items-stretch border-b-2 -mb-px transition-colors ${
        active ? "min-w-32 border-accent text-text" : "min-w-20 border-transparent text-text-tertiary hover:text-text"
      }`}
    >
      <button
        type="button"
        role="tab"
        id={`tab-file-${file.fileId}`}
        data-side-tab={file.fileId}
        aria-selected={active}
        aria-controls={active ? `panel-file-${file.fileId}` : undefined}
        tabIndex={active ? 0 : -1}
        onClick={onShow}
        onKeyDown={(event) => {
          if (event.key === "Delete") onClose();
        }}
        title={title}
        className={`flex min-h-11 min-w-0 flex-1 items-center gap-1.5 pl-2 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${active ? "pr-7" : "pr-2"}`}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="truncate">{title.replace(/\.(pdf|md|markdown)$/i, "")}</span>
        {unsaved && (
          <>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning-500" aria-hidden="true" />
            <span className="sr-only">{t("Unsaved")}</span>
          </>
        )}
      </button>
      {/* keyboard and screen reader users close with Delete or the button in the file's header */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
        className={`absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-radius-sm hover:bg-subtle hover:text-text ${
          active ? "" : "pointer-events-none bg-sidebar opacity-0 group-hover:pointer-events-auto group-hover:opacity-100"
        }`}
      >
        <XMarkIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/** Everything that opens beside the main note: files, AI, details and tasks. */
export default function NoteInspectorPanel({
  presentation = "desktop",
}: {
  presentation?: "desktop" | "drawer";
}) {
  const { t } = useI18n();
  const router = useRouter();
  const paneA = useLayoutStore((s) => s.paneA);
  const paneB = useLayoutStore((s) => s.paneB);
  const sideFiles = useLayoutStore((s) => s.sideFiles);
  const savedTab = useLayoutStore((s) => s.rightPanelTab);
  const expanded = useLayoutStore((s) => s.rightPanelExpanded);
  const setRightPanelTab = useLayoutStore((s) => s.setRightPanelTab);
  const setRightPanelExpanded = useLayoutStore((s) => s.setRightPanelExpanded);
  const showSideFile = useLayoutStore((s) => s.showSideFile);
  const closeSideFile = useLayoutStore((s) => s.closeSideFile);
  const tabListRef = useRef<HTMLDivElement>(null);
  const [dropActive, setDropActive] = useState(false);

  // phones open files as pages, so the drawer only holds the tools
  const isDrawer = presentation === "drawer";
  const files = isDrawer ? [] : sideFiles;
  const shownFileId = savedTab === "file" && !isDrawer ? paneB?.fileId : undefined;
  const activeTool: RightPanelTab | null = shownFileId ? null : savedTab === "file" ? "ai" : savedTab;
  const activeTab = shownFileId ?? activeTool;
  const tabs = [...files.map((file) => file.fileId), ...TOOL_TABS];

  const [recentFiles, setRecentFiles] = useState<string[]>([]);
  useEffect(() => {
    if (!shownFileId) return;
    setRecentFiles((recent) => [shownFileId, ...recent.filter((id) => id !== shownFileId)]);
  }, [shownFileId]);
  const [chatNoteId, setChatNoteId] = useState<string>();
  useEffect(() => {
    if (activeTool === "ai") setChatNoteId(paneA.fileId);
  }, [activeTool, paneA.fileId]);

  // one live editor beside the main one, plus a few read-only viewers
  const live = new Set<string>();
  const recentLive = [...new Set([...(shownFileId ? [shownFileId] : []), ...recentFiles])]
    .flatMap((id) => files.find((file) => file.fileId === id) ?? []);
  recentLive.filter((file) => file.fileType === "note").slice(0, 1).forEach((file) => live.add(file.fileId));
  recentLive.filter((file) => file.fileType !== "note").slice(0, MAX_LIVE_VIEWERS).forEach((file) => live.add(file.fileId));

  const showTab = (tab: string) => {
    const tool = TOOL_TABS.find((name) => name === tab);
    if (tool) setRightPanelTab(tool);
    else showSideFile(tab);
  };
  const focusTab = (tab: string) =>
    tabListRef.current?.querySelector<HTMLButtonElement>(`[data-side-tab="${CSS.escape(tab)}"]`)?.focus();

  useEffect(() => {
    if (activeTab) {
      tabListRef.current
        ?.querySelector(`[data-side-tab="${CSS.escape(activeTab)}"]`)
        ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }, [activeTab]);

  const closeFile = (fileId: string) => {
    const hadFocus = tabListRef.current?.contains(document.activeElement);
    closeSideFile(fileId);
    if (!hadFocus) return;
    requestAnimationFrame(() => {
      tabListRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
    });
  };

  const toolLabels = { ai: t("AI"), meta: t("Details"), tasks: t("Tasks") };

  return (
    <div
      className="@container relative flex h-full w-full min-w-0 flex-col text-text"
      onDragOver={isDrawer ? undefined : (event) => {
        // files dragged in from the desktop are the editor's to handle
        if (!event.dataTransfer.types.includes(FILE_DRAG_MIME)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropActive(true);
      }}
      onDragLeave={isDrawer ? undefined : (event) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setDropActive(false);
      }}
      onDrop={isDrawer ? undefined : (event) => {
        if (!event.dataTransfer.types.includes(FILE_DRAG_MIME)) return;
        event.preventDefault();
        setDropActive(false);
        const payload = parseFileDragPayload(event.dataTransfer.getData(FILE_DRAG_MIME));
        if (payload) placeDroppedFile(payload, "B", router.push);
      }}
    >
      {dropActive && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-2 z-30 rounded-radius-md border border-accent/60 bg-accent-soft/60" />
      )}
      <div className="flex min-h-11 shrink-0 items-stretch border-b border-border-subtle">
        <div
          ref={tabListRef}
          role="tablist"
          aria-label={t("Side panel")}
          className="flex min-w-0 flex-1 items-stretch px-1.5"
          onKeyDown={(event) => {
            const index = tabs.indexOf(activeTab ?? "ai");
            const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
              : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
                : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
            if (next === null) return;
            event.preventDefault();
            showTab(tabs[next]);
            focusTab(tabs[next]);
          }}
        >
          {/* only the files scroll, so the tools are always in reach */}
          {files.length > 0 && (
            <div role="presentation" className="-mb-px flex min-w-0 items-stretch overflow-x-auto overflow-y-hidden pb-px [scrollbar-width:none]">
              {files.map((file) => (
                <SideFileTab
                  key={file.fileId}
                  file={file}
                  active={shownFileId === file.fileId}
                  onShow={() => showSideFile(file.fileId)}
                  onClose={() => closeFile(file.fileId)}
                />
              ))}
            </div>
          )}
          {TOOL_TABS.map((tab) => {
            const Icon = TOOL_ICONS[tab];
            const active = activeTool === tab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                id={`tab-${tab}`}
                data-side-tab={tab}
                aria-selected={active}
                aria-controls={active ? `panel-${tab}` : undefined}
                aria-label={toolLabels[tab]}
                title={toolLabels[tab]}
                tabIndex={active ? 0 : -1}
                onClick={() => setRightPanelTab(tab)}
                className={`flex min-h-11 shrink-0 items-center gap-1.5 border-b-2 px-2.5 text-sm font-medium -mb-px transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                  active ? "border-accent text-text" : "border-transparent text-text-tertiary hover:text-text"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span className={files.length ? "hidden @lg:inline" : ""}>{toolLabels[tab]}</span>
              </button>
            );
          })}
        </div>
        {!isDrawer && (
          <button
            type="button"
            onClick={() => setRightPanelExpanded(!expanded)}
            aria-pressed={expanded}
            aria-label={t("Fill the window")}
            title={t("Fill the window")}
            className="ui-icon-button my-auto mr-1.5 shrink-0"
          >
            {expanded
              ? <ArrowsPointingInIcon className="h-4 w-4" aria-hidden="true" />
              : <ArrowsPointingOutIcon className="h-4 w-4" aria-hidden="true" />}
          </button>
        )}
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {files.filter((file) => live.has(file.fileId)).map((file) => (
          <SideView
            key={file.fileId}
            id={`panel-file-${file.fileId}`}
            tabId={`tab-file-${file.fileId}`}
            active={shownFileId === file.fileId}
          >
            <EditorPane pane="B" file={file} />
          </SideView>
        ))}

        {(activeTool === "ai" || (chatNoteId === paneA.fileId && !!paneA.fileId)) && (
          <SideView id="panel-ai" tabId="tab-ai" active={activeTool === "ai"}>
            {paneA.fileId ? (
              <NoteSidebarChat
                key={paneA.fileId}
                noteId={paneA.fileId}
                noteTitle={paneA.title}
              />
            ) : (
              <div className="p-4 flex flex-col items-center gap-2 text-center">
                <p className="text-xs text-text-tertiary">
                  {t("Select a note to start chatting with AI.")}
                </p>
                <a
                  href="/chat"
                  className="text-xs text-text-tertiary hover:text-text-secondary transition-colors"
                >
                  {t("Open AI chat")}
                </a>
              </div>
            )}
          </SideView>
        )}

        {activeTool === "meta" && (
          <SideView id="panel-meta" tabId="tab-meta" active>
            <NoteDetails file={paneA} presentation={presentation} />
          </SideView>
        )}

        {activeTool === "tasks" && (
          <SideView id="panel-tasks" tabId="tab-tasks" active>
            <TodoTab surface={isDrawer ? "full" : "compact"} />
          </SideView>
        )}
      </div>
    </div>
  );
}
