"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { z } from "zod";
import {
  Group as PanelGroup,
  Panel,
  Separator as PanelResizeHandle,
} from "react-resizable-panels";
import useLayoutStore from "@/lib/notes/state/layout";
import useNoteTreeStore from "@/lib/notes/state/tree";
import { schedulePrefetch } from "@/lib/notes/prefetch";
import useMediaQuery from "@/lib/hooks/use-media-query";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useNoteTreeInitialization from "@/lib/notes/hooks/use-note-tree-initialization";
import PrimaryNavigation from "@/components/navigation/primary-navigation";
import MobileAppHeader from "@/components/navigation/mobile-app-header";
import MobileDrawer from "@/components/navigation/mobile-drawer";
import MobileBottomNavigation from "@/components/navigation/mobile-bottom-navigation";
import CanvasTokenBanner from "@/components/canvas/canvas-token-banner";
import MobileLibrary from "@/components/notes/mobile-library";
import StudyHome from "@/components/notes/study-home";
import FirstLoginWelcome from "@/components/notes/first-login-welcome";

import { resolveNoteRoute } from "@/lib/notes/utils/note-route";
import { buildFileSpec } from "@/lib/notes/utils/file-spec";

function LibraryLoading() {
  const { t } = useI18n();
  return (
    <div role="status" className="flex h-full items-center justify-center text-sm text-text-secondary">
      {t("Loading...")}
    </div>
  );
}

const NoteTreePanel = dynamic(
  () => import("@/components/notes/note-tree-panel"),
);
const MainEditorPane = dynamic(
  () => import("@/components/editor/main-editor-pane"),
);
const NoteInspectorPanel = dynamic(
  () => import("@/components/notes/note-inspector-panel"),
);
const TrashPage = dynamic(() => import("@/components/notes/trash-page"));

interface NotesWorkspaceProps {
  view?: "notes" | "trash";
}

const routeNoteSchema = z.object({
  id: z.string(),
  title: z.string().nullish(),
  s3Key: z.string().nullish(),
  mimeType: z.string().nullish(),
});

let lastLayoutWasDesktop: boolean | null = null;

export default function NotesWorkspace({
  view = "notes",
}: NotesWorkspaceProps) {
  const { t } = useI18n();
  const pathname = usePathname();
  const router = useRouter();
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const noteDependenciesReady = useNoteTreeInitialization();
  const treeWidth = useLayoutStore((s) => s.treeWidth);
  const rightPanelWidth = useLayoutStore((s) => s.rightPanelWidth);
  const rightPanelOpen = useLayoutStore((s) => s.rightPanelOpen);
  const rightPanelTab = useLayoutStore((s) => s.rightPanelTab);
  const setRightPanelOpen = useLayoutStore((s) => s.setRightPanelOpen);
  const sidePanelWidth = useLayoutStore((s) => s.sidePanelWidth);
  const rightPanelExpanded = useLayoutStore((s) => s.rightPanelExpanded);
  const hasSideFiles = useLayoutStore((s) => s.sideFiles.length > 0);
  const setSizes = useLayoutStore((s) => s.setSizes);
  const setPaneA = useLayoutStore((s) => s.setPaneA);
  const paneAFileId = useLayoutStore((s) => s.paneA.fileId);
  const treeGeneration = useNoteTreeStore((s) => s.generation);
  const [handledRoute, setHandledRoute] = useState<string>();
  const treeWidthRef = useRef(treeWidth);
  const sidePanelWidthRef = useRef(sidePanelWidth);
  const isTrashView = view === "trash";

  const sidePanelShown = rightPanelOpen && !isTrashView && (!!paneAFileId || hasSideFiles);

  const fillsWindow = sidePanelShown && rightPanelExpanded;

  // the panel defaults open on desktop, below that it is an explicit drawer.
  // close it on arriving at the narrow layout, by loading there or by rotating
  // a tablet. not per mount: opening the drawer lazy-loads the inspector, which
  // can remount this component and would close the drawer just opened
  useEffect(() => {
    if (isDesktop === null) return;
    const arrivedNarrow = !isDesktop && lastLayoutWasDesktop !== false;
    lastLayoutWasDesktop = isDesktop;
    if (arrivedNarrow && useLayoutStore.getState().rightPanelOpen) {
      setRightPanelOpen(false);
    }
  }, [isDesktop, setRightPanelOpen]);
  const atLibrary = !isTrashView && pathname === "/notes";
  const library = useNoteTreeStore((s) => {
    if (!s.initLoaded) return s.error ? "error" : "loading";
    return s.tree.items[s.tree.rootId].children.length > 0 ? "ready" : "empty";
  });
  const showStudyHome = atLibrary && !paneAFileId && library === "ready";

  const routeKey = `${treeGeneration}:${pathname ?? ""}`;
  const route = resolveNoteRoute(pathname);
  const primaryLoading = route.type === "load" &&
    handledRoute !== routeKey &&
    route.noteId !== paneAFileId;

  useLayoutEffect(() => {
    if (!noteDependenciesReady) return;
    const route = resolveNoteRoute(pathname);
    if (route.type !== "load") {
      setHandledRoute(routeKey);
      if (route.type === "redirect") {
        console.warn("note_route_invalid");
        router.replace("/notes");
      }
      return;
    }

    // pane-first navigation and split-pane moves must not reopen the old route
    const initialPaneId = useLayoutStore.getState().paneA.fileId;
    const fileId = route.noteId;
    if (fileId === initialPaneId) {
      setHandledRoute(routeKey);
      return;
    }

    const controller = new AbortController();
    const requestIsCurrent = () =>
      !controller.signal.aborted &&
      useNoteTreeStore.getState().generation === treeGeneration;
    const canApplyRoute = () => {
      if (!requestIsCurrent()) return false;
      if (useLayoutStore.getState().paneA.fileId === initialPaneId) return true;
      setHandledRoute(routeKey);
      return false;
    };
    // enough to pick a viewer. the editor reads the text itself
    void fetch(`/api/notes/${fileId}?fields=id,title,s3Key,mimeType`, { signal: controller.signal })
      .then(async (response) => {
        if (response.status === 404) {
          if (canApplyRoute()) router.replace("/notes");
          return;
        }
        if (!response.ok)
          throw new Error(`note fetch failed: ${response.status}`);
        const note = routeNoteSchema.parse(await response.json());
        if (note.id !== fileId.toLowerCase()) throw new Error("Invalid note response");
        if (canApplyRoute()) {
          setPaneA(buildFileSpec(note));
          setHandledRoute(routeKey);
        }
      })
      .catch(() => {
        if (!canApplyRoute()) return;
        console.error("note_load_failed");
        setPaneA({ fileId, fileType: "note", title: fileId });
        setHandledRoute(routeKey);
      });

    return () => controller.abort();
  }, [noteDependenciesReady, pathname, routeKey, router, setPaneA, treeGeneration]);

  const initLoaded = useNoteTreeStore((s) => s.initLoaded);
  useEffect(() => {
    if (initLoaded && isDesktop === true) schedulePrefetch();
  }, [initLoaded, isDesktop]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const state = useLayoutStore.getState();
      const target = event.target;
      const canSwitchPane =
        target === document.body ||
        (target instanceof HTMLElement &&
          target.dataset.paneShortcut === "true");

      if (
        event.key === "Tab" &&
        isDesktop === true &&
        canSwitchPane &&
        state.paneB &&
        state.rightPanelOpen &&
        state.rightPanelTab === "file" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey
      ) {
        event.preventDefault();
        state.setActivePane(state.activePane === "A" ? "B" : "A");
      }

      // a popover inside that already handled Escape keeps the panel open, and
      // Escape in the note never puts away a file someone is reading beside it
      if (event.key === "Escape" && state.rightPanelOpen && !event.defaultPrevented) {
        if (state.rightPanelExpanded) state.setRightPanelExpanded(false);
        else if (state.rightPanelTab !== "file") state.setRightPanelOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isDesktop]);

  const inspectorTitle =
    rightPanelTab === "meta"
      ? t("Details")
      : rightPanelTab === "tasks"
        ? t("Tasks")
        : rightPanelTab === "ai"
          ? t("AI Chat")
          : t("Side panel");

  return (
    <div className="relative flex h-app w-screen flex-col bg-background">
      {!isTrashView && <FirstLoginWelcome />}
      {isTrashView && (
        <MobileAppHeader title={isTrashView ? t("Trash") : t("Notes")} />
      )}

      {isDesktop === false && (
        <>
          {!isTrashView && (
            <MobileDrawer
              open={rightPanelOpen}
              onClose={() => setRightPanelOpen(false)}
              title={inspectorTitle}
              side="right"
              className="lg:hidden"
              panelClassName="sm:w-[94vw] sm:max-w-md"
            >
              <NoteInspectorPanel presentation="drawer" />
            </MobileDrawer>
          )}
        </>
      )}

      {isDesktop === false && <CanvasTokenBanner />}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {isDesktop === true && (
          <PanelGroup
            orientation="horizontal"
            className="min-w-0 flex-1"
            onLayoutChanged={() => {
              setSizes(
                treeWidthRef.current,
                rightPanelWidth,
                sidePanelWidthRef.current,
              );
            }}
          >
            <Panel
              id="note-tree"
              inert={fillsWindow}
              defaultSize={`${treeWidth}px`}
              minSize="240px"
              maxSize="600px"
              groupResizeBehavior="preserve-pixel-size"
              onResize={({ inPixels }) => {
                treeWidthRef.current = inPixels;
              }}
              className="flex min-w-0"
            >
              <PrimaryNavigation variant="sidebar">
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  <NoteTreePanel />
                </div>
              </PrimaryNavigation>
            </Panel>

            <PanelResizeHandle
              inert={fillsWindow}
              aria-label={t("Resize notes panel")}
              className="w-px cursor-col-resize bg-border transition-colors hover:bg-accent/40 active:bg-accent/60"
            />

            <Panel id="note-editor" inert={fillsWindow} minSize="320px" className="flex min-w-0 flex-col">
              <CanvasTokenBanner />
              <main
                aria-label={isTrashView ? t("Trash") : showStudyHome ? t("Notes") : t("Note editor")}
                className="min-h-0 w-full flex-1 overflow-hidden bg-background"
              >
                {!noteDependenciesReady || (atLibrary && !paneAFileId && library === "loading") ? (
                  <LibraryLoading />
                ) : isTrashView ? (
                  <TrashPage />
                ) : showStudyHome ? (
                  <StudyHome />
                ) : (
                  <MainEditorPane primaryLoading={primaryLoading} />
                )}
              </main>
            </Panel>

            {sidePanelShown && (
              <PanelResizeHandle
                inert={fillsWindow}
                aria-label={t("Resize side panel")}
                className="w-px cursor-col-resize bg-border transition-colors hover:bg-accent/40 active:bg-accent/60"
              />
            )}

            {sidePanelShown && (
              <Panel
                id="note-inspector"
                defaultSize={`${sidePanelWidth}px`}
                minSize="300px"
                maxSize="1400px"
                groupResizeBehavior="preserve-pixel-size"
                onResize={({ inPixels }) => {
                  sidePanelWidthRef.current = inPixels;
                }}
                className="flex min-w-0"
              >
                <div className={`glass-panel flex flex-col overflow-hidden ${fillsWindow ? "fixed inset-x-0 top-0 z-50 h-app" : "h-full w-full"}`}>
                  <NoteInspectorPanel />
                </div>
              </Panel>
            )}
          </PanelGroup>
        )}

        {isDesktop !== true && (
          <main
            aria-label={
              isTrashView
                ? t("Trash")
                : atLibrary
                  ? t("Notes")
                  : t("Note editor")
            }
            className="h-full min-h-0 w-full overflow-hidden bg-background"
          >
            {isDesktop === null || !noteDependenciesReady ? (
              <LibraryLoading />
            ) : isTrashView ? (
              <TrashPage />
            ) : atLibrary ? (
              <MobileLibrary />
            ) : (
              <MainEditorPane primaryLoading={primaryLoading} />
            )}
          </main>
        )}
      </div>
      {(atLibrary || isTrashView) && <MobileBottomNavigation />}
    </div>
  );
}
