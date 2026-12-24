// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import useLayoutStore from "@/lib/notes/state/layout";

const paneA = {
  fileId: "11111111-1111-4111-8111-111111111111",
  fileType: "note" as const,
  title: "Pane A",
};
const paneB = {
  fileId: "22222222-2222-4222-8222-222222222222",
  fileType: "note" as const,
  title: "Pane B",
};

describe("layout pane coordination", () => {
  beforeEach(() => {
    useLayoutStore.getState().resetWorkspace();
    useLayoutStore.setState({
      paneA,
      paneB,
      sideFiles: [paneB],
      rightPanelTab: "file",
      rightPanelOpen: true,
      activePane: "B",
      selectedNode: paneB.fileId,
    });
  });

  it("closes only pane B when its note is unavailable", () => {
    const surviving = useLayoutStore
      .getState()
      .dismissUnavailablePane("B", paneB.fileId);

    expect(surviving).toEqual(paneA);
    expect(useLayoutStore.getState()).toMatchObject({
      paneA,
      paneB: null,
      activePane: "A",
      selectedNode: paneA.fileId,
    });
  });

  it("promotes pane B when pane A's note is unavailable", () => {
    const surviving = useLayoutStore
      .getState()
      .dismissUnavailablePane("A", paneA.fileId);

    expect(surviving).toEqual({ ...paneB, draftOwner: "B" });
    expect(useLayoutStore.getState()).toMatchObject({
      paneA: paneB,
      paneB: null,
      activePane: "A",
      selectedNode: paneB.fileId,
    });
  });

  it("does not close a pane after a stale request finishes", () => {
    const surviving = useLayoutStore
      .getState()
      .dismissUnavailablePane("B", paneA.fileId);

    expect(surviving).toBeUndefined();
    expect(useLayoutStore.getState()).toMatchObject({ paneA, paneB });
  });

  it("leaves an empty primary pane when its only note is unavailable", () => {
    useLayoutStore.setState({ paneB: null, sideFiles: [], selectedNode: paneA.fileId });

    const surviving = useLayoutStore
      .getState()
      .dismissUnavailablePane("A", paneA.fileId);

    expect(surviving).toBeNull();
    expect(useLayoutStore.getState()).toMatchObject({
      paneA: { fileId: "", fileType: "note" },
      paneB: null,
      activePane: "A",
      selectedNode: null,
    });
  });

  it("keeps panel widths within usable limits", () => {
    useLayoutStore.getState().setSizes(700, 700, 50);

    expect(useLayoutStore.getState()).toMatchObject({
      treeWidth: 600,
      rightPanelWidth: 600,
      sidePanelWidth: 300,
    });
  });

  const swap = () => {
    const { paneA: main, placeFileInPane } = useLayoutStore.getState();
    placeFileInPane(main, "B", "A");
  };

  it("keeps draft ownership with each note when swapping panes", () => {
    swap();
    expect(useLayoutStore.getState()).toMatchObject({
      paneA: { ...paneB, draftOwner: "B" },
      paneB: { ...paneA, draftOwner: "A" },
    });
    useLayoutStore.getState().setPaneA(paneB);
    expect(useLayoutStore.getState().paneA.draftOwner).toBe("B");
    swap();
    expect(useLayoutStore.getState()).toMatchObject({
      paneA: { ...paneA, draftOwner: "A" },
      paneB: { ...paneB, draftOwner: "B" },
    });
  });

  it("never gives the main note and its copy in a side tab the same draft", () => {
    swap();
    useLayoutStore.getState().setPaneB(useLayoutStore.getState().paneA);
    const pdf = { fileId: "slides", fileType: "pdf" as const };
    useLayoutStore.getState().setPaneB(pdf);
    // the copy sits in a background tab now, and still owns its draft
    useLayoutStore.getState().setPaneA(paneB);
    const { paneA: main, sideFiles } = useLayoutStore.getState();
    const copy = sideFiles.find((file) => file.fileId === main.fileId);
    expect(main).toMatchObject({ ...paneB, draftOwner: "B" });
    expect(copy?.draftOwner).toBe("A");
  });

  it("swaps open panes atomically when a pane is dropped on the other", () => {
    let updates = 0;
    const unsubscribe = useLayoutStore.subscribe(() => updates++);

    useLayoutStore.getState().placeFileInPane(paneA, "B", "A");
    unsubscribe();

    expect(updates).toBe(1);
    expect(useLayoutStore.getState()).toMatchObject({
      paneA: paneB,
      paneB: paneA,
      activePane: "B",
      selectedNode: paneA.fileId,
    });
  });

  it("adds a tab for a file dragged from the tree and keeps the others", () => {
    const treeFile = {
      fileId: "33333333-3333-4333-8333-333333333333",
      fileType: "pdf" as const,
      title: "Tree file",
    };

    useLayoutStore.getState().placeFileInPane(treeFile, "B");

    expect(useLayoutStore.getState()).toMatchObject({
      paneA,
      paneB: treeFile,
      activePane: "B",
      sideFiles: [paneB, treeFile],
      selectedNode: treeFile.fileId,
    });
  });

  it("does not duplicate a lone pane when it is dragged to the empty side", () => {
    useLayoutStore.setState({ paneB: null, sideFiles: [], rightPanelTab: "ai" });

    useLayoutStore.getState().placeFileInPane(paneA, "B", "A");

    expect(useLayoutStore.getState()).toMatchObject({ paneA, paneB: null });
  });

  it("gives each main note back its own tabs", () => {
    const store = useLayoutStore.getState();
    const slides = { fileId: "slides-7", fileType: "pdf" as const };
    store.setPaneB(slides);
    store.setRightPanelTab("ai");

    store.setPaneA({ fileId: "lecture-8", fileType: "note" });
    expect(useLayoutStore.getState()).toMatchObject({ sideFiles: [], paneB: null, rightPanelTab: "ai" });

    store.setPaneA(paneA);
    const restored = useLayoutStore.getState();
    expect(restored.sideFiles.map((file) => file.fileId)).toEqual([paneB.fileId, slides.fileId]);
    expect(restored).toMatchObject({ paneB: slides, rightPanelTab: "ai" });
  });

  it("puts a note's tabs back after swapping it out and going back", () => {
    const slides = { fileId: "slides-7", fileType: "pdf" as const };
    useLayoutStore.getState().setPaneB(slides);
    useLayoutStore.getState().placeFileInPane(slides, "A", "B");
    expect(useLayoutStore.getState().sideFiles.map((file) => file.fileId)).toEqual([paneB.fileId, paneA.fileId]);
    useLayoutStore.getState().setPaneA(paneA);
    const { sideFiles, paneB: shown } = useLayoutStore.getState();
    expect(sideFiles.map((file) => file.fileId)).toEqual([paneB.fileId, slides.fileId]);
    expect(shown?.fileId).toBe(slides.fileId);
  });

  it("keeps files opened beside an empty main pane when a note opens there", () => {
    useLayoutStore.getState().resetWorkspace();
    useLayoutStore.getState().setPaneB({ fileId: "slides", fileType: "pdf" });
    useLayoutStore.getState().setPaneA(paneA);
    expect(useLayoutStore.getState()).toMatchObject({ paneB: { fileId: "slides" }, rightPanelTab: "file" });
  });

  it("moves to the neighbouring tab on close, then to the AI tab", () => {
    const store = useLayoutStore.getState();
    store.setPaneB({ fileId: "slides", fileType: "pdf" });
    store.closeSideFile("slides");
    expect(useLayoutStore.getState()).toMatchObject({ paneB, rightPanelTab: "file" });
    store.closeSideFile(paneB.fileId);
    expect(useLayoutStore.getState()).toMatchObject({
      paneB: null, sideFiles: [], rightPanelTab: "ai", activePane: "A",
    });
  });

  it("forgets every note's tabs when the account changes", () => {
    useLayoutStore.getState().setPaneA({ fileId: "lecture-8", fileType: "note" });
    expect(Object.keys(useLayoutStore.getState().rememberedTabs)).toEqual([paneA.fileId]);
    useLayoutStore.getState().resetWorkspace();
    expect(useLayoutStore.getState()).toMatchObject({
      sideFiles: [], paneB: null, rememberedTabs: {}, rightPanelTab: "ai",
    });
  });

  it("turns a second pane saved by the old layout into a side tab", () => {
    const { merge } = useLayoutStore.persist.getOptions();
    const merged = merge?.(
      { paneA, paneB: { ...paneB, draftOwner: "B" }, rightPanelOpen: false, rightPanelTab: "meta" },
      useLayoutStore.getInitialState(),
    );
    expect(merged).toMatchObject({
      paneA,
      paneB: { ...paneB, draftOwner: "B" },
      sideFiles: [{ fileId: paneB.fileId }],
      rightPanelOpen: true,
      rightPanelTab: "file",
    });
  });
});
