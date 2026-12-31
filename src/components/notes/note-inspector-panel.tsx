"use client";

import { Popover, PopoverPanel } from "@/components/navigation/swipe-popups";

import { useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { PopoverButton } from "@headlessui/react";
import { useRouter } from "next/navigation";
import {
  ArrowsPointingInIcon,
  ArrowsPointingOutIcon,
  DocumentIcon,
  DocumentTextIcon,
  FilmIcon,
  PhotoIcon,
  PlusIcon,
  SparklesIcon,
} from "@heroicons/react/24/outline";
import useLayoutStore, { shownSideTab, sideTabs, type FileSpec } from "@/lib/notes/state/layout";
import useNoteTreeStore from "@/lib/notes/state/tree";
import useSaveIndicatorStore, { saveIndicatorKey } from "@/lib/notes/state/save-indicator";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { displayFileTitle, FILE_DRAG_MIME, parseFileDragPayload } from "@/lib/notes/utils/file-spec";
import { placeDroppedFile } from "@/lib/notes/utils/open-linked-file";
import NoteDetails from "./note-details";
import SidePanelChoices, { SIDE_TOOLS } from "./side-panel-choices";
import SidePanelTab, { SIDE_TAB_MIME } from "./side-panel-tab";

const SidePanelChat = dynamic(
  () => import("./side-panel-chat"),
  { ssr: false }
);
const TodoTab = dynamic(
  () => import("@/components/notes/todo-tab"),
  { ssr: false }
);
const EditorPane = dynamic(() => import("@/components/editor/editor-pane"));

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

  return (
    <SidePanelTab
      id={file.fileId}
      panelId={`panel-${file.fileId}`}
      title={displayFileTitle(title)}
      tooltip={title}
      icon={FILE_ICONS[file.fileType]}
      active={active}
      unsaved={unsaved}
      file={file}
      onShow={onShow}
      onClose={onClose}
    />
  );
}

/** Everything that opens beside the main note: files, chats, details and tasks. */
export default function NoteInspectorPanel({
  presentation = "desktop",
}: {
  presentation?: "desktop" | "drawer";
}) {
  const { t } = useI18n();
  const router = useRouter();
  const paneA = useLayoutStore((s) => s.paneA);
  const sideFiles = useLayoutStore((s) => s.sideFiles);
  const savedTab = useLayoutStore(shownSideTab);
  const chats = useLayoutStore((s) => s.chats);
  const expanded = useLayoutStore((s) => s.rightPanelExpanded);
  const setRightPanelExpanded = useLayoutStore((s) => s.setRightPanelExpanded);
  const showTab = useLayoutStore((s) => s.showSideTab);
  const openTools = useLayoutStore((s) => s.openTools);
  const tabOrder = useLayoutStore((s) => s.tabOrder);
  const closeSideTab = useLayoutStore((s) => s.closeSideTab);
  const moveSideTab = useLayoutStore((s) => s.moveSideTab);
  const tabListRef = useRef<HTMLDivElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const [dropActive, setDropActive] = useState(false);

  // phones open files as pages, so the drawer only holds the tools
  const isDrawer = presentation === "drawer";
  const files = isDrawer ? [] : sideFiles;
  const tabs = sideTabs({ openTools, chats, sideFiles: files, tabOrder });
  const activeTab = savedTab && tabs.includes(savedTab) ? savedTab : isDrawer ? tabs[0] ?? null : null;
  const shownFileId = files.find((file) => file.fileId === activeTab)?.fileId;
  const shownChatId = chats.find((chat) => chat.id === activeTab)?.id;

  const [recentFiles, setRecentFiles] = useState<string[]>([]);
  useEffect(() => {
    if (!shownFileId) return;
    setRecentFiles((recent) => [shownFileId, ...recent.filter((id) => id !== shownFileId)]);
  }, [shownFileId]);
  // a chat stays mounted once shown, so its answer carries on behind other tabs
  const [seenChats, setSeenChats] = useState<string[]>([]);
  useEffect(() => {
    if (shownChatId) setSeenChats((seen) => (seen.includes(shownChatId) ? seen : [...seen, shownChatId]));
  }, [shownChatId]);

  // one live editor beside the main one, plus a few read-only viewers
  const live = new Set<string>();
  const recentLive = [...new Set([...(shownFileId ? [shownFileId] : []), ...recentFiles])]
    .flatMap((id) => files.find((file) => file.fileId === id) ?? []);
  recentLive.filter((file) => file.fileType === "note").slice(0, 1).forEach((file) => live.add(file.fileId));
  recentLive.filter((file) => file.fileType !== "note").slice(0, MAX_LIVE_VIEWERS).forEach((file) => live.add(file.fileId));

  const focusTab = (tab: string) =>
    tabListRef.current?.querySelector<HTMLButtonElement>(`[data-side-tab="${CSS.escape(tab)}"]`)?.focus();

  useEffect(() => {
    if (activeTab) {
      tabListRef.current
        ?.querySelector(`[data-side-tab="${CSS.escape(activeTab)}"]`)
        ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }, [activeTab]);

  const closeTab = (id: string) => {
    const hadFocus = tabListRef.current?.contains(document.activeElement);
    closeSideTab(id);
    if (!hadFocus) return;
    requestAnimationFrame(() => {
      const next = tabListRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
      (next ?? addButtonRef.current)?.focus();
    });
  };

  const dropTab = (event: React.DragEvent<HTMLDivElement>) => {
    const id = event.dataTransfer.getData(SIDE_TAB_MIME);
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const others = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-side-tab]")]
      .filter((tab) => tab.dataset.sideTab !== id);
    const before = others.filter((tab) => {
      const { left, width } = tab.getBoundingClientRect();
      return rtl ? event.clientX < left + width / 2 : event.clientX > left + width / 2;
    });
    moveSideTab(id, before.length);
  };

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
          className="-mb-px flex min-w-0 items-stretch overflow-x-auto overflow-y-hidden pb-px pl-1.5 [scrollbar-width:none]"
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes(SIDE_TAB_MIME)) return;
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = "move";
            setDropActive(false);
          }}
          onDrop={(event) => {
            if (!event.dataTransfer.types.includes(SIDE_TAB_MIME)) return;
            event.preventDefault();
            event.stopPropagation();
            dropTab(event);
          }}
          onKeyDown={(event) => {
            if (!(event.target instanceof HTMLElement) || !event.target.dataset.sideTab || !tabs.length) return;
            const index = tabs.indexOf(event.target.dataset.sideTab);
            const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
            const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            const by = rtl ? -step : step;
            if (by && event.ctrlKey && event.shiftKey) {
              event.preventDefault();
              moveSideTab(tabs[index], index + by);
              return;
            }
            const next = by ? (index + by + tabs.length) % tabs.length
              : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
            if (next === null) return;
            event.preventDefault();
            showTab(tabs[next]);
            focusTab(tabs[next]);
          }}
        >
          {tabs.map((id) => {
            const file = files.find((open) => open.fileId === id);
            const props = { active: activeTab === id, onShow: () => showTab(id), onClose: () => closeTab(id) };
            if (file) return <SideFileTab key={id} file={file} {...props} />;
            const chat = chats.find((open) => open.id === id);
            if (chat) {
              const title = chat.title || t("New AI chat");
              return (
                <SidePanelTab key={id} id={id} panelId={`panel-${id}`} title={title} tooltip={title} icon={SparklesIcon} {...props} />
              );
            }
            const tool = SIDE_TOOLS.find((entry) => entry.id === id);
            return tool && (
              <SidePanelTab
                key={id}
                id={id}
                panelId={`panel-${id}`}
                title={t(tool.label)}
                tooltip={t(tool.hint)}
                icon={tool.icon}
                {...props}
              />
            );
          })}
        </div>
        <Popover className="my-auto mr-auto shrink-0 px-1">
          <PopoverButton
            ref={addButtonRef}
            className="ui-icon-button"
            aria-label={t("Open in the side panel")}
            title={t("Open in the side panel")}
          >
            <PlusIcon className="h-4 w-4" aria-hidden="true" />
          </PopoverButton>
          <PopoverPanel
            anchor={{ to: "bottom end", gap: 4, padding: 8 }}
            className="z-[60] w-80 max-w-[calc(100vw-1rem)] rounded-radius-lg border border-border-subtle bg-surface-overlay p-1.5 shadow-xl focus:outline-none"
          >
            {({ close }) => <SidePanelChoices toolsOnly={isDrawer} onChosen={() => close()} />}
          </PopoverPanel>
        </Popover>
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
        {!activeTab && (
          <div className="mx-auto flex h-full max-w-sm flex-col justify-center overflow-y-auto p-4">
            <p className="px-3 pb-2 text-sm font-medium text-text-secondary">{t("Open something beside your note")}</p>
            <SidePanelChoices toolsOnly={isDrawer} />
          </div>
        )}
        {files.filter((file) => live.has(file.fileId)).map((file) => (
          <SideView
            key={file.fileId}
            id={`panel-${file.fileId}`}
            tabId={`tab-${file.fileId}`}
            active={shownFileId === file.fileId}
          >
            <EditorPane pane="B" file={file} />
          </SideView>
        ))}

        {chats.filter((chat) => chat.id === shownChatId || seenChats.includes(chat.id)).map((chat) => (
          <SideView key={chat.id} id={`panel-${chat.id}`} tabId={`tab-${chat.id}`} active={chat.id === shownChatId}>
            <SidePanelChat chat={chat} />
          </SideView>
        ))}

        {activeTab === "meta" && (
          <SideView id="panel-meta" tabId="tab-meta" active>
            <NoteDetails file={paneA} presentation={presentation} />
          </SideView>
        )}

        {activeTab === "tasks" && (
          <SideView id="panel-tasks" tabId="tab-tasks" active>
            <TodoTab surface={isDrawer ? "full" : "compact"} />
          </SideView>
        )}
      </div>
    </div>
  );
}
