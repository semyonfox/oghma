import { create } from "zustand";
import { persist } from "zustand/middleware";
import { isRecord } from "@/lib/utils/is-record";
import { generateUUID } from "@/lib/utils/uuid";

export type FileType = "note" | "pdf" | "image" | "video" | "text" | "attachment";
type NavSection =
  "notes" | "calendar" | "coursework" | "chat" | "quiz" | "study-map" | "settings";
type SideTool = "meta" | "tasks";
export type RightPanelTab = SideTool | "ai";
// "file" shows paneB, "ai" shows chatId and "empty" is a panel with every tab closed
type SideTab = RightPanelTab | "file" | "empty";
export type PaneId = "A" | "B";

const MAX_SIDE_FILES = 8;
const MAX_CHATS = 8;
const MAX_SOURCE_TABS = 3;
const MAX_ORDERED_TABS = 60;

interface PaneState {
  fileId: string;
  fileType: FileType;
  title?: string;
  sourcePath?: string;
  editMode?: boolean; // For notes only
  lastOpened?: number; // timestamp
  draftOwner?: "A" | "B";
  sourceOf?: string; // opened with this note as its original, not picked by the reader
}

function isFileType(value: unknown): value is FileType {
  return value === "note" || value === "pdf" || value === "image" || value === "video"
    || value === "text" || value === "attachment";
}

function isPaneState(value: unknown): value is PaneState {
  if (!isRecord(value)) return false;
  return (
    typeof value.fileId === "string" &&
    isFileType(value.fileType) &&
    (value.title === undefined || typeof value.title === "string") &&
    (value.sourcePath === undefined || typeof value.sourcePath === "string") &&
    (value.editMode === undefined || typeof value.editMode === "boolean") &&
    (value.lastOpened === undefined || typeof value.lastOpened === "number") &&
    (value.sourceOf === undefined || typeof value.sourceOf === "string") &&
    (value.draftOwner === undefined || value.draftOwner === "A" || value.draftOwner === "B")
  );
}

export interface FileSpec extends PaneState {}

interface ChatScopeItem {
  id: string;
  title: string;
}

/** A chat tab. Until its first question it has no session and follows the main note. */
export interface SideChat {
  id: string;
  sessionId?: string;
  title?: string;
  notes: ChatScopeItem[];
  folders: ChatScopeItem[];
}

const EMPTY_PANE: PaneState = { fileId: "", fileType: "note" };

function isTool(value: unknown): value is SideTool {
  return value === "meta" || value === "tasks";
}

function isSideTab(value: unknown): value is SideTab {
  return isTool(value) || value === "ai" || value === "file" || value === "empty";
}

type OpenTabs = Pick<LayoutState, "openTools" | "chats" | "sideFiles" | "tabOrder">;

/** Tool names, chat tab ids and file ids in the order the side panel shows them. */
export function sideTabs({ openTools, chats, sideFiles, tabOrder }: OpenTabs): string[] {
  const open = [
    ...chats.map((chat) => chat.id),
    ...openTools,
    ...sideFiles.map((file) => file.fileId),
  ];
  const placed = tabOrder.filter((id) => open.includes(id));
  return [...placed, ...open.filter((id) => !placed.includes(id))];
}

/** The tab on screen, if there is one. */
export function shownSideTab(
  { rightPanelTab, chatId, paneB }: Pick<LayoutState, "rightPanelTab" | "chatId" | "paneB">,
): string | null {
  if (rightPanelTab === "file") return paneB?.fileId ?? null;
  if (rightPanelTab === "ai") return chatId;
  return rightPanelTab === "empty" ? null : rightPanelTab;
}

function showTab(open: Pick<LayoutState, "chats" | "sideFiles">, id: string | undefined) {
  const file = open.sideFiles.find((candidate) => candidate.fileId === id);
  if (file) return { rightPanelTab: "file" as const, paneB: file };
  const chat = open.chats.find((candidate) => candidate.id === id);
  if (chat) return { rightPanelTab: "ai" as const, chatId: chat.id };
  return { rightPanelTab: isTool(id) ? id : "empty" as const };
}

function newChat(): SideChat {
  return { id: generateUUID(), notes: [], folders: [] };
}

// one unused chat is enough, so asking for a new one again goes back to it
function openChat(state: LayoutState, chat?: Omit<SideChat, "id">) {
  const open = state.chats.find((candidate) => candidate.sessionId === chat?.sessionId);
  if (open) return { rightPanelTab: "ai" as const, chatId: open.id };
  const opened = { ...newChat(), ...chat };
  return {
    rightPanelTab: "ai" as const,
    chatId: opened.id,
    chats: [...state.chats, opened].slice(-MAX_CHATS),
    tabOrder: [...sideTabs(state), opened.id],
  };
}

function openNoteChat(state: LayoutState) {
  const about = state.chats.filter(({ notes, folders }) =>
    notes.length === 1 && !folders.length && notes[0].id === state.paneA.fileId);
  const chat = about.find(({ id }) => id === state.chatId) ?? about.at(-1);
  return openChat(state, chat);
}

function openTool(state: LayoutState, tool: RightPanelTab) {
  if (tool === "ai") return openNoteChat(state);
  if (state.openTools.includes(tool)) return { rightPanelTab: tool };
  return {
    rightPanelTab: tool,
    openTools: [...state.openTools, tool],
    tabOrder: [...sideTabs(state), tool],
  };
}

function readFiles(value: unknown): FileSpec[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.filter((file): file is FileSpec => {
    if (!isPaneState(file) || !file.fileId || seen.has(file.fileId)) return false;
    seen.add(file.fileId);
    return true;
  }).slice(-MAX_SIDE_FILES);
}

function readScope(value: unknown): ChatScopeItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) =>
    isRecord(item) && typeof item.id === "string" && typeof item.title === "string"
      ? [{ id: item.id, title: item.title }]
      : []);
}

function readChats(value: unknown): SideChat[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((chat) =>
    isRecord(chat) && typeof chat.id === "string"
      ? [{
          id: chat.id,
          sessionId: typeof chat.sessionId === "string" ? chat.sessionId : undefined,
          title: typeof chat.title === "string" ? chat.title : undefined,
          notes: readScope(chat.notes),
          folders: readScope(chat.folders),
        }]
      : []).slice(-MAX_CHATS);
}

function withDraftOwner(
  file: FileSpec,
  pane: PaneId,
  current: FileSpec | null | undefined,
  other: FileSpec | null | undefined,
): FileSpec {
  const preferred = current?.fileId === file.fileId
    ? current.draftOwner ?? pane
    : file.draftOwner ?? pane;
  const otherOwner = other?.draftOwner ?? (pane === "A" ? "B" : "A");
  const draftOwner = other?.fileId === file.fileId && preferred === otherOwner
    ? otherOwner === "A" ? "B" : "A"
    : preferred;
  return { ...file, draftOwner };
}

function findSideFile(files: FileSpec[], fileId: string): FileSpec | undefined {
  return files.find((file) => file.fileId === fileId);
}

// a note's sourcePath is its whole body, and every tab is kept in localStorage
function asSideFile(file: FileSpec): FileSpec {
  return file.fileType === "note" ? { ...file, sourcePath: undefined } : file;
}

function openBeside(state: LayoutState, file: FileSpec) {
  const existing = findSideFile(state.sideFiles, file.fileId);
  const opened = {
    ...withDraftOwner(asSideFile(file), "B", existing, state.paneA),
    lastOpened: Date.now(),
  };
  let sideFiles = existing
    ? state.sideFiles.map((open) => (open === existing ? opened : open))
    : [...state.sideFiles, opened];
  if (sideFiles.length > MAX_SIDE_FILES) {
    const oldest = sideFiles.reduce((a, b) => ((b.lastOpened ?? 0) < (a.lastOpened ?? 0) ? b : a));
    sideFiles = sideFiles.filter((open) => open !== oldest);
  }
  return {
    sideFiles,
    paneB: opened,
    rightPanelTab: "file" as const,
    rightPanelOpen: true,
    ...(existing ? {} : { tabOrder: [...sideTabs(state), file.fileId] }),
  };
}

// opening a lecture brings its own slides along, unless the reader picked
// another file to have beside their notes. only the last few such tabs stay
function openNoteSource(state: LayoutState, file: FileSpec, show: boolean) {
  const shown = state.rightPanelTab === "file" ? state.paneB : null;
  const existing = findSideFile(state.sideFiles, file.fileId);
  const sources = state.sideFiles.filter((open) => open.sourceOf);
  const opened = openBeside(state, {
    ...file,
    sourceOf: existing && !existing.sourceOf ? undefined : state.paneA.fileId,
  });
  const stale = opened.sideFiles
    .filter((open) => open.sourceOf && open.fileId !== shown?.fileId)
    .toReversed()
    .toSorted((x, y) => (y.lastOpened ?? 0) - (x.lastOpened ?? 0))
    .slice(MAX_SOURCE_TABS - (shown?.sourceOf ? 1 : 0));
  const sideFiles = opened.sideFiles.filter((open) => !stale.includes(open));
  if (show || shown?.sourceOf || shown?.fileId === state.paneA.fileId || (!shown && !sources.length)) {
    return {
      ...opened,
      sideFiles,
      rightPanelOpen: state.rightPanelOpen || show || !sources.length,
    };
  }
  return {
    sideFiles,
    tabOrder: opened.tabOrder ?? state.tabOrder,
    paneB: findSideFile(sideFiles, state.paneB?.fileId ?? "") ?? opened.paneB,
  };
}

function closeTab(state: LayoutState, id: string) {
  const tabs = sideTabs(state);
  const index = tabs.indexOf(id);
  if (index < 0) return null;
  const sideFiles = state.sideFiles.filter((file) => file.fileId !== id);
  const closed = {
    openTools: state.openTools.filter((tool) => tool !== id),
    chats: state.chats.filter((chat) => chat.id !== id),
    sideFiles,
    paneB: state.paneB?.fileId === id ? sideFiles[0] ?? null : state.paneB,
  };
  if (shownSideTab(state) !== id) return closed;
  const next = showTab(closed, tabs[index + 1] ?? tabs[index - 1]);
  return { ...closed, ...next, ...(next.rightPanelTab === "file" ? {} : { activePane: "A" as const }) };
}

// side tabs stay as they are when the main note changes
function showInMain(state: LayoutState, file: FileSpec | undefined) {
  const same = !!file && file.fileId === state.paneA.fileId;
  const paneA = file
    ? withDraftOwner(file, "A", same ? state.paneA : null, findSideFile(state.sideFiles, file.fileId))
    : EMPTY_PANE;
  return same ? { paneA } : { paneA, rightPanelExpanded: false, activePane: "A" as const };
}

interface LayoutState {
  activeNav: NavSection;

  // A is the main note. B is the file tab last shown in the side panel, and is
  // always one of sideFiles
  paneA: PaneState;
  paneB: PaneState | null;
  sideFiles: FileSpec[];
  chats: SideChat[];
  chatId: string | null; // the chat last shown
  activePane: "A" | "B"; // Track which pane has focus for keyboard shortcuts

  rightPanelOpen: boolean;
  rightPanelTab: SideTab;
  openTools: SideTool[];
  tabOrder: string[]; // may name closed tabs, read it through sideTabs
  rightPanelExpanded: boolean; // fills the window, not remembered

  // UI sizes (persist to localStorage)
  treeWidth: number; // 240-600px
  rightPanelWidth: number; // calendar tasks, 250-600px
  sidePanelWidth: number; // notes side panel, 300-1400px

  selectedNode: string | null;

  setActiveNav: (nav: NavSection) => void;
  setPaneA: (file: FileSpec | undefined) => void;
  setPaneB: (file: FileSpec | undefined) => void;
  openNoteSource: (file: FileSpec, show?: boolean) => void;
  showSideTab: (id: string) => void;
  openChat: (chat?: Omit<SideChat, "id">) => void;
  startChat: (id: string, chat: Omit<SideChat, "id">) => void;
  renameChat: (sessionId: string, title: string) => void;
  closeChat: (sessionId: string) => void;
  closeSideTab: (id: string) => void;
  closeOtherSideTabs: (id: string) => void;
  moveSideTab: (id: string, toIndex: number) => void;
  placeFileInPane: (file: FileSpec, target: PaneId, source?: PaneId) => void;
  dismissUnavailablePane: (
    pane: "A" | "B",
    fileId: string,
  ) => FileSpec | null | undefined;
  setActivePane: (pane: "A" | "B") => void;
  setRightPanelOpen: (open: boolean) => void;
  toggleRightPanel: () => void;
  setRightPanelExpanded: (expanded: boolean) => void;
  setRightPanelTab: (tab: RightPanelTab) => void;
  openRightPanelTab: (tab: RightPanelTab) => void;
  setSizes: (tree: number, right: number, side: number) => void;
  resetWorkspace: () => void;
}

const firstChat: SideChat = { id: "chat", notes: [], folders: [] };

const useLayoutStore = create<LayoutState>()(
  persist(
    (set) => ({
      activeNav: "notes",
      paneA: { fileId: "", fileType: "note" as FileType },
      paneB: null,
      sideFiles: [],
      chats: [firstChat],
      chatId: firstChat.id,
      activePane: "A",
      // the Atlas layout keeps the side panel open on the AI tab until the user closes it
      rightPanelOpen: true,
      rightPanelTab: "ai",
      openTools: [],
      tabOrder: [],
      rightPanelExpanded: false,
      treeWidth: 256,
      rightPanelWidth: 280,
      // leaves the note its full toolbar on a 1280px laptop
      sidePanelWidth: 380,
      selectedNode: null,

      setActiveNav: (nav) => set({ activeNav: nav }),

      setPaneA: (file) =>
        set((state) => ({
          ...showInMain(state, file),
          selectedNode: file?.fileId || null,
        })),

      setPaneB: (file) =>
        set((state) => {
          if (file) return openBeside(state, file);
          return state.paneB ? closeTab(state, state.paneB.fileId) ?? { paneB: null } : state;
        }),

      openNoteSource: (file, show = false) => set((state) => openNoteSource(state, file, show)),

      showSideTab: (id) =>
        set((state) => {
          const file = findSideFile(state.sideFiles, id);
          if (file) {
            // slides picked beside any other note are there on purpose
            const sourceOf = file.sourceOf === state.paneA.fileId ? file.sourceOf : undefined;
            return { ...openBeside(state, { ...file, sourceOf }), activePane: "B" };
          }
          return sideTabs(state).includes(id) ? { ...showTab(state, id), activePane: "A" } : state;
        }),
      openChat: (chat) => set((state) => ({ ...openChat(state, chat), activePane: "A" })),
      startChat: (id, chat) =>
        set((state) => ({
          chats: state.chats.map((open) => (open.id === id ? { id, ...chat } : open)),
        })),
      renameChat: (sessionId, title) =>
        set((state) => ({
          chats: state.chats.map((chat) => (chat.sessionId === sessionId ? { ...chat, title } : chat)),
        })),
      closeChat: (sessionId) =>
        set((state) => {
          const chat = state.chats.find((open) => open.sessionId === sessionId);
          return chat ? closeTab(state, chat.id) ?? state : state;
        }),

      closeSideTab: (id) => set((state) => closeTab(state, id) ?? state),
      closeOtherSideTabs: (id) =>
        set((state) => {
          if (!sideTabs(state).includes(id)) return state;
          const kept = {
            openTools: state.openTools.filter((tool) => tool === id),
            chats: state.chats.filter((chat) => chat.id === id),
            sideFiles: state.sideFiles.filter((file) => file.fileId === id),
          };
          return { ...kept, paneB: null, activePane: "A", ...showTab(kept, id) };
        }),
      moveSideTab: (id, toIndex) =>
        set((state) => {
          const tabs = sideTabs(state);
          if (!tabs.includes(id)) return state;
          const order = tabs.filter((tab) => tab !== id);
          order.splice(Math.max(0, Math.min(order.length, toIndex)), 0, id);
          return {
            tabOrder: [...order, ...state.tabOrder.filter((tab) => !order.includes(tab))]
              .slice(0, MAX_ORDERED_TABS),
          };
        }),

      // Place tree files or move open files in one state update. Moves between
      // the main note and a side tab swap the two files so neither editor is
      // briefly overwritten.
      placeFileInPane: (file, target, source) => {
        set((state) => {
          if (source === target) {
            if (target === "B" && findSideFile(state.sideFiles, file.fileId)) {
              return { ...openBeside(state, file), activePane: "B", selectedNode: file.fileId };
            }
            return { activePane: target, selectedNode: file.fileId };
          }

          if (source) {
            // the main note only trades places with a file the side panel is showing
            const sideFile = source === "B"
              ? findSideFile(state.sideFiles, file.fileId)
              : state.rightPanelOpen && state.rightPanelTab === "file" ? state.paneB : null;
            if (!sideFile) return state;
            if (source === "A" && state.paneA.fileId !== file.fileId) return state;

            const paneA = {
              ...sideFile,
              draftOwner: sideFile.draftOwner ?? "B",
              sourceOf: undefined,
            };
            const moved = {
              ...asSideFile(state.paneA),
              draftOwner: state.paneA.draftOwner ?? "A",
              lastOpened: Date.now(),
            };
            if (!moved.fileId) {
              return {
                activePane: "A",
                ...closeTab(state, sideFile.fileId),
                paneA,
                selectedNode: paneA.fileId,
              };
            }
            return {
              paneA,
              paneB: moved,
              sideFiles: state.sideFiles
                .filter((open) => open.fileId === sideFile.fileId || open.fileId !== moved.fileId)
                .map((open) => (open.fileId === sideFile.fileId ? moved : open)),
              tabOrder: sideTabs(state)
                .filter((id) => id !== moved.fileId)
                .map((id) => (id === sideFile.fileId ? moved.fileId : id)),
              rightPanelTab: "file",
              rightPanelOpen: true,
              rightPanelExpanded: false,
              activePane: target,
              selectedNode: file.fileId,
            };
          }

          if (target === "A") {
            return {
              ...showInMain(state, file),
              activePane: "A",
              selectedNode: file.fileId,
            };
          }

          return {
            ...openBeside(state, file),
            activePane: "B",
            selectedNode: file.fileId,
          };
        });
      },

      // Remove a file only if the failed request still belongs to that pane.
      // When pane A disappears, promote the current side file so the surviving
      // editor remains usable and the URL can follow it.
      dismissUnavailablePane: (pane, fileId) => {
        let survivingFile: FileSpec | null | undefined;

        set((state) => {
          if (pane === "B") {
            const closed = closeTab(state, fileId);
            if (!closed) return state;
            survivingFile = state.paneA.fileId ? state.paneA : null;
            return {
              ...closed,
              activePane: "A",
              selectedNode: state.paneA.fileId || null,
            };
          }

          if (state.paneA.fileId !== fileId) return state;
          if (!state.paneB) {
            survivingFile = null;
            return { paneA: EMPTY_PANE, activePane: "A", selectedNode: null };
          }

          const promoted: FileSpec = {
            ...state.paneB,
            draftOwner: state.paneB.draftOwner ?? "B",
            sourceOf: undefined,
          };
          survivingFile = promoted;
          return {
            ...closeTab(state, promoted.fileId),
            paneA: promoted,
            activePane: "A",
            selectedNode: promoted.fileId,
          };
        });

        return survivingFile;
      },

      setActivePane: (pane) => set({ activePane: pane }),

      setRightPanelOpen: (open) =>
        set(open ? { rightPanelOpen: true } : {
          rightPanelOpen: false,
          rightPanelExpanded: false,
          activePane: "A",
        }),
      toggleRightPanel: () =>
        set((state) => ({ rightPanelOpen: !state.rightPanelOpen })),
      setRightPanelExpanded: (expanded) => set({ rightPanelExpanded: expanded }),
      setRightPanelTab: (tab) => set((state) => ({ ...openTool(state, tab), activePane: "A" })),
      openRightPanelTab: (tab) =>
        set((state) => {
          const opened = { ...state, ...openTool(state, tab) };
          const closing = state.rightPanelOpen && shownSideTab(opened) === shownSideTab(state);
          return closing
            ? { rightPanelOpen: false, rightPanelExpanded: false, activePane: "A" }
            : { ...openTool(state, tab), rightPanelOpen: true, activePane: "A" };
        }),

      setSizes: (tree, right, side) => {
        set({
          treeWidth: Math.max(240, Math.min(600, tree)),
          rightPanelWidth: Math.max(250, Math.min(600, right)),
          sidePanelWidth: Math.max(300, Math.min(1400, side)),
        });
      },

      resetWorkspace: () =>
        set((state) => {
          const chats = state.chats.length ? [newChat()] : [];
          return {
            activeNav: "notes",
            paneA: EMPTY_PANE,
            paneB: null,
            sideFiles: [],
            chats,
            chatId: chats[0]?.id ?? null,
            activePane: "A",
            rightPanelExpanded: false,
            // the side panel's open state and tools are device preferences, not
            // per-account data, and resetting them here raced phone taps
            ...showTab(
              { chats, sideFiles: [] },
              isTool(state.rightPanelTab) ? state.rightPanelTab : chats[0]?.id ?? state.openTools[0],
            ),
            tabOrder: [],
            selectedNode: null,
          };
        }),
    }),
    {
      name: "oghmaNotes-layout-store",
      partialize: (state) => ({
        treeWidth: state.treeWidth,
        rightPanelWidth: state.rightPanelWidth,
        rightPanelOpen: state.rightPanelOpen,
        rightPanelTab: state.rightPanelTab,
        openTools: state.openTools,
        tabOrder: state.tabOrder,
        sidePanelWidth: state.sidePanelWidth,
        paneA: state.paneA,
        paneB: state.paneB,
        sideFiles: state.sideFiles,
        chats: state.chats,
        chatId: state.chatId,
      }),
      merge: (persistedState, currentState) => {
        if (!isRecord(persistedState)) return currentState;

        // before side tabs existed, an open second pane sat beside the inspector
        const oldPaneB = persistedState.sideFiles === undefined &&
          isPaneState(persistedState.paneB) && persistedState.paneB.fileId
          ? asSideFile(persistedState.paneB)
          : null;
        const lastFile = isPaneState(persistedState.paneB) ? persistedState.paneB.fileId : null;
        const mainId = isPaneState(persistedState.paneA) ? persistedState.paneA.fileId : undefined;
        const savedFiles = oldPaneB ? [oldPaneB] : readFiles(persistedState.sideFiles);
        const sideFiles = persistedState.chats !== undefined ? savedFiles : savedFiles.map((file) =>
          file.fileId === lastFile && file.fileType === "pdf" ? { ...file, sourceOf: mainId } : file);
        const paneB = sideFiles.find((file) => file.fileId === lastFile) ?? sideFiles[0] ?? null;
        const savedTab = isSideTab(persistedState.rightPanelTab)
          ? persistedState.rightPanelTab
          : currentState.rightPanelTab;
        // tools were fixed before tabs, so keep the one in use next to a chat
        const openTools = Array.isArray(persistedState.openTools)
          ? [...new Set(persistedState.openTools.filter(isTool))]
          : isTool(savedTab) ? [savedTab] : [];
        const chats = Array.isArray(persistedState.chats) ? readChats(persistedState.chats) : [firstChat];
        const chatId = chats.find((chat) => chat.id === persistedState.chatId)?.id ?? chats[0]?.id ?? null;
        const saved = shownSideTab({ rightPanelTab: savedTab, chatId, paneB });
        const open = { chats, sideFiles };
        const shown = oldPaneB?.fileId
          ?? (isTool(saved) && !openTools.includes(saved) ? null : saved)
          ?? chatId ?? openTools[0] ?? paneB?.fileId;

        return {
          ...currentState,
          treeWidth:
            typeof persistedState.treeWidth === "number"
              ? persistedState.treeWidth
              : currentState.treeWidth,
          rightPanelWidth:
            typeof persistedState.rightPanelWidth === "number"
              ? persistedState.rightPanelWidth
              : currentState.rightPanelWidth,
          sidePanelWidth:
            typeof persistedState.sidePanelWidth === "number"
              ? persistedState.sidePanelWidth
              : currentState.sidePanelWidth,
          rightPanelOpen: oldPaneB
            ? true
            : typeof persistedState.rightPanelOpen === "boolean"
              ? persistedState.rightPanelOpen
              : currentState.rightPanelOpen,
          openTools,
          chats,
          chatId,
          tabOrder: Array.isArray(persistedState.tabOrder)
            ? persistedState.tabOrder.filter((id): id is string => typeof id === "string").slice(0, MAX_ORDERED_TABS)
            : [],
          paneA: isPaneState(persistedState.paneA)
            ? persistedState.paneA
            : currentState.paneA,
          paneB,
          sideFiles,
          ...showTab(open, shown),
        };
      },
    },
  ),
);

export default useLayoutStore;
