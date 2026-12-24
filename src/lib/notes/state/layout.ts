import { create } from "zustand";
import { persist } from "zustand/middleware";
import { isRecord } from "@/lib/utils/is-record";

export type FileType = "note" | "pdf" | "image" | "video" | "text" | "attachment";
type NavSection =
  "notes" | "search" | "calendar" | "coursework" | "chat" | "quiz" | "study-map" | "settings";
export type RightPanelTab = "meta" | "ai" | "tasks";
// "file" shows paneB, the others are the built-in tools
export type SideTab = RightPanelTab | "file";
export type PaneId = "A" | "B";

const MAX_SIDE_FILES = 8;
const MAX_REMEMBERED_NOTES = 40;

interface PaneState {
  fileId: string;
  fileType: FileType;
  title?: string;
  sourcePath?: string;
  editMode?: boolean; // For notes only
  lastOpened?: number; // timestamp
  draftOwner?: "A" | "B";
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
    (value.draftOwner === undefined || value.draftOwner === "A" || value.draftOwner === "B")
  );
}

export interface FileSpec extends PaneState {}

interface SideTabs {
  files: FileSpec[];
  fileId: string | null;
  tab: SideTab;
}

const EMPTY_PANE: PaneState = { fileId: "", fileType: "note" };

function isSideTab(value: unknown): value is SideTab {
  return value === "meta" || value === "ai" || value === "tasks" || value === "file";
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

function readRememberedTabs(value: unknown): Record<string, SideTabs> {
  if (!isRecord(value)) return {};
  const remembered: Record<string, SideTabs> = {};
  for (const [noteId, tabs] of Object.entries(value)) {
    if (!isRecord(tabs) || !isSideTab(tabs.tab)) continue;
    const files = readFiles(tabs.files);
    if (!files.length) continue;
    remembered[noteId] = {
      files,
      fileId: typeof tabs.fileId === "string" ? tabs.fileId : null,
      tab: tabs.tab,
    };
  }
  return remembered;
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
  return { sideFiles, paneB: opened, rightPanelTab: "file" as const, rightPanelOpen: true };
}

function closeBeside(state: LayoutState, fileId: string) {
  const index = state.sideFiles.findIndex((file) => file.fileId === fileId);
  if (index < 0) return null;
  const sideFiles = state.sideFiles.filter((file) => file.fileId !== fileId);
  if (state.paneB?.fileId !== fileId) return { sideFiles };
  const paneB = sideFiles[index] ?? sideFiles[index - 1] ?? null;
  return {
    sideFiles,
    paneB,
    ...(paneB ? {} : {
      activePane: "A" as const,
      rightPanelTab: state.rightPanelTab === "file" ? "ai" as const : state.rightPanelTab,
    }),
  };
}

// each main note keeps its own side tabs, so opening another lecture swaps
// the whole set instead of piling its slides on top of the last one's
function showInMain(state: LayoutState, file: FileSpec | undefined) {
  if (file && file.fileId === state.paneA.fileId) {
    return {
      paneA: withDraftOwner(file, "A", state.paneA, findSideFile(state.sideFiles, file.fileId)),
    };
  }

  const { [state.paneA.fileId]: _previous, ...others } = state.rememberedTabs;
  const entries = Object.entries(others);
  if (state.paneA.fileId && state.sideFiles.length) {
    entries.push([state.paneA.fileId, {
      files: state.sideFiles,
      fileId: state.paneB?.fileId ?? null,
      tab: state.rightPanelTab,
    }]);
  }
  const rememberedTabs = Object.fromEntries(entries.slice(-MAX_REMEMBERED_NOTES));
  // files opened beside an empty main pane belong to the first note opened there
  const orphaned = state.paneA.fileId ? undefined : {
    files: state.sideFiles,
    fileId: state.paneB?.fileId ?? null,
    tab: state.rightPanelTab,
  };
  const restored = file ? rememberedTabs[file.fileId] ?? orphaned : undefined;
  const sideFiles = restored?.files ?? [];
  return {
    paneA: file
      ? withDraftOwner(file, "A", null, findSideFile(sideFiles, file.fileId))
      : EMPTY_PANE,
    sideFiles,
    paneB: sideFiles.find((open) => open.fileId === restored?.fileId) ?? sideFiles[0] ?? null,
    rightPanelTab: restored?.tab ?? (state.rightPanelTab === "file" ? "ai" as const : state.rightPanelTab),
    rightPanelExpanded: false,
    activePane: "A" as const,
    rememberedTabs,
  };
}

interface LayoutState {
  activeNav: NavSection;

  // A is the main note. B is the file tab last shown in the side panel, and is
  // always one of sideFiles
  paneA: PaneState;
  paneB: PaneState | null;
  sideFiles: FileSpec[];
  rememberedTabs: Record<string, SideTabs>;
  activePane: "A" | "B"; // Track which pane has focus for keyboard shortcuts

  rightPanelOpen: boolean;
  rightPanelTab: SideTab;
  rightPanelExpanded: boolean; // fills the window, not remembered

  // UI sizes (persist to localStorage)
  treeWidth: number; // 240-600px
  rightPanelWidth: number; // calendar tasks, 250-600px
  sidePanelWidth: number; // notes side panel, 300-1400px

  selectedNode: string | null;

  setActiveNav: (nav: NavSection) => void;
  setPaneA: (file: FileSpec | undefined) => void;
  setPaneB: (file: FileSpec | undefined) => void;
  showSideFile: (fileId: string) => void;
  closeSideFile: (fileId: string) => void;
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

const useLayoutStore = create<LayoutState>()(
  persist(
    (set) => ({
      activeNav: "notes",
      paneA: { fileId: "", fileType: "note" as FileType },
      paneB: null,
      sideFiles: [],
      rememberedTabs: {},
      activePane: "A",
      // the Atlas layout keeps the side panel open on the AI tab until the user closes it
      rightPanelOpen: true,
      rightPanelTab: "ai",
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
          return state.paneB ? closeBeside(state, state.paneB.fileId) ?? { paneB: null } : state;
        }),

      showSideFile: (fileId) =>
        set((state) => {
          const file = findSideFile(state.sideFiles, fileId);
          return file ? { ...openBeside(state, file), activePane: "B" } : state;
        }),

      closeSideFile: (fileId) => set((state) => closeBeside(state, fileId) ?? state),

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

            const paneA = { ...sideFile, draftOwner: sideFile.draftOwner ?? "B" };
            const moved = {
              ...asSideFile(state.paneA),
              draftOwner: state.paneA.draftOwner ?? "A",
              lastOpened: Date.now(),
            };
            if (!moved.fileId) {
              return {
                activePane: "A",
                ...closeBeside(state, sideFile.fileId),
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
              // going back to the old main note finds its tabs as they were
              rememberedTabs: {
                ...state.rememberedTabs,
                [moved.fileId]: { files: state.sideFiles, fileId: sideFile.fileId, tab: "file" },
              },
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
            const closed = closeBeside(state, fileId);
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

          const promoted: FileSpec = { ...state.paneB, draftOwner: state.paneB.draftOwner ?? "B" };
          survivingFile = promoted;
          return {
            ...closeBeside(state, promoted.fileId),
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
      // the tools always describe the main note
      setRightPanelTab: (tab) => set({ rightPanelTab: tab, activePane: "A" }),
      openRightPanelTab: (tab) =>
        set((state) => ({
          rightPanelOpen:
            state.rightPanelOpen && state.rightPanelTab === tab ? false : true,
          rightPanelTab: tab,
        })),

      setSizes: (tree, right, side) => {
        set({
          treeWidth: Math.max(240, Math.min(600, tree)),
          rightPanelWidth: Math.max(250, Math.min(600, right)),
          sidePanelWidth: Math.max(300, Math.min(1400, side)),
        });
      },

      resetWorkspace: () =>
        set((state) => ({
          activeNav: "notes",
          paneA: EMPTY_PANE,
          paneB: null,
          sideFiles: [],
          rememberedTabs: {},
          activePane: "A",
          rightPanelExpanded: false,
          // the side panel's open state and tool tab are device preferences, not
          // per-account data, and resetting them here raced phone taps
          rightPanelTab: state.rightPanelTab === "file" ? "ai" : state.rightPanelTab,
          selectedNode: null,
        })),
    }),
    {
      name: "oghmaNotes-layout-store",
      partialize: (state) => ({
        treeWidth: state.treeWidth,
        rightPanelWidth: state.rightPanelWidth,
        rightPanelOpen: state.rightPanelOpen,
        rightPanelTab: state.rightPanelTab,
        sidePanelWidth: state.sidePanelWidth,
        paneA: state.paneA,
        paneB: state.paneB,
        sideFiles: state.sideFiles,
        rememberedTabs: state.rememberedTabs,
      }),
      merge: (persistedState, currentState) => {
        if (!isRecord(persistedState)) return currentState;

        // before side tabs existed, an open second pane sat beside the inspector
        const oldPaneB = persistedState.sideFiles === undefined &&
          isPaneState(persistedState.paneB) && persistedState.paneB.fileId
          ? asSideFile(persistedState.paneB)
          : null;
        const sideFiles = oldPaneB ? [oldPaneB] : readFiles(persistedState.sideFiles);
        const lastFile = isPaneState(persistedState.paneB) ? persistedState.paneB.fileId : null;
        const paneB = sideFiles.find((file) => file.fileId === lastFile) ?? sideFiles[0] ?? null;
        const savedTab = isSideTab(persistedState.rightPanelTab)
          ? persistedState.rightPanelTab
          : currentState.rightPanelTab;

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
          rightPanelTab: oldPaneB ? "file" : savedTab === "file" && !paneB ? "ai" : savedTab,
          paneA: isPaneState(persistedState.paneA)
            ? persistedState.paneA
            : currentState.paneA,
          paneB,
          sideFiles,
          rememberedTabs: readRememberedTabs(persistedState.rememberedTabs),
        };
      },
    },
  ),
);

export default useLayoutStore;
