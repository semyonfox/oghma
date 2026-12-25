// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import useLayoutStore, { shownSideTab, sideTabs } from "@/lib/notes/state/layout";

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

const blank = { id: "blank", notes: [], folders: [] };
const about = (id: string, sessionId: string) =>
  ({ sessionId, title: sessionId, notes: [{ id, title: id }], folders: [] });

describe("layout pane coordination", () => {
  beforeEach(() => {
    useLayoutStore.getState().resetWorkspace();
    useLayoutStore.setState({
      paneA,
      paneB,
      sideFiles: [paneB],
      rightPanelTab: "file",
      openTools: [],
      chats: [blank],
      chatId: blank.id,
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

  it("leaves the side tabs alone when the main note changes", () => {
    const store = useLayoutStore.getState();
    const slides = { fileId: "slides-7", fileType: "pdf" as const };
    store.setPaneB(slides);
    store.setPaneA({ fileId: "lecture-8", fileType: "note" });
    expect(useLayoutStore.getState()).toMatchObject({
      paneA: { fileId: "lecture-8" }, paneB: slides, rightPanelTab: "file",
    });
    expect(sideTabs(useLayoutStore.getState())).toEqual([blank.id, paneB.fileId, slides.fileId]);
  });

  describe("a lecture's own slides", () => {
    const pdf = (fileId: string) => ({ fileId, fileType: "pdf" as const });
    const lecture = (id: string) => {
      useLayoutStore.getState().setPaneA({ fileId: `lecture-${id}`, fileType: "note" });
      useLayoutStore.getState().openNoteSource(pdf(`slides-${id}`));
    };
    const files = () => sideTabs(useLayoutStore.getState()).filter((id) => id !== blank.id);
    beforeEach(() => useLayoutStore.setState({ paneB: null, sideFiles: [], rightPanelTab: "ai" }));

    const shown = () => shownSideTab(useLayoutStore.getState());

    it("open beside it without closing the last lecture's, up to a few", () => {
      lecture("6");
      lecture("7");
      lecture("8");
      expect(files()).toEqual(["slides-6", "slides-7", "slides-8"]);
      expect(shown()).toBe("slides-8");
      lecture("9");
      expect(files()).toEqual(["slides-7", "slides-8", "slides-9"]);
    });

    it("never cover or close a file the reader opened", () => {
      lecture("1");
      useLayoutStore.getState().placeFileInPane(pdf("other"), "B");
      for (const id of ["2", "3", "4", "5"]) lecture(id);
      expect(files()).toEqual(["other", "slides-3", "slides-4", "slides-5"]);
      expect(shown()).toBe("other");
    });

    it("stay in view once picked beside another note", () => {
      lecture("8");
      lecture("7");
      useLayoutStore.getState().showSideTab("slides-8");
      lecture("9");
      expect(shown()).toBe("slides-8");
      expect(files()).toEqual(["slides-8", "slides-7", "slides-9"]);
    });

    it("do not interrupt a chat or reopen a closed panel", () => {
      lecture("7");
      useLayoutStore.getState().setRightPanelTab("ai");
      useLayoutStore.getState().setRightPanelOpen(false);
      lecture("8");
      expect(files()).toEqual(["slides-7", "slides-8"]);
      expect(useLayoutStore.getState()).toMatchObject({ rightPanelTab: "ai", rightPanelOpen: false });
    });
  });

  it("moves to the neighbouring tab on close, then to the chat", () => {
    const store = useLayoutStore.getState();
    store.setPaneB({ fileId: "slides", fileType: "pdf" });
    store.closeSideTab("slides");
    expect(useLayoutStore.getState()).toMatchObject({ paneB, rightPanelTab: "file" });
    store.closeSideTab(paneB.fileId);
    expect(useLayoutStore.getState()).toMatchObject({
      paneB: null, sideFiles: [], rightPanelTab: "ai", activePane: "A",
    });
  });

  it("forgets files and chats when the account changes", () => {
    useLayoutStore.getState().openChat(about(paneA.fileId, "private question"));
    useLayoutStore.getState().resetWorkspace();
    const { sideFiles, chats, rightPanelTab } = useLayoutStore.getState();
    expect(sideFiles).toEqual([]);
    expect(chats).toMatchObject([{ notes: [], folders: [] }]);
    expect(chats[0].sessionId).toBeUndefined();
    expect(rightPanelTab).toBe("ai");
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

  it("leaves an empty panel when every tab is closed, and opens a tool again", () => {
    const store = useLayoutStore.getState();
    store.closeSideTab(paneB.fileId);
    store.closeSideTab(blank.id);
    expect(sideTabs(useLayoutStore.getState())).toEqual([]);
    expect(useLayoutStore.getState()).toMatchObject({ paneB: null, rightPanelTab: "empty" });
    store.setRightPanelTab("tasks");
    store.setRightPanelTab("meta");
    store.setRightPanelTab("tasks");
    expect(sideTabs(useLayoutStore.getState())).toEqual(["tasks", "meta"]);
    expect(useLayoutStore.getState().rightPanelTab).toBe("tasks");
  });

  it("gives every chat its own tab, and goes back to the tab a chat already has", () => {
    const store = useLayoutStore.getState();
    store.startChat(blank.id, about(paneA.fileId, "first"));
    store.openChat();
    const second = useLayoutStore.getState().chatId;
    store.openChat();
    expect(useLayoutStore.getState().chats).toHaveLength(2);
    store.openChat(about(paneA.fileId, "first"));
    expect(useLayoutStore.getState()).toMatchObject({ chatId: blank.id, rightPanelTab: "ai" });
    expect(useLayoutStore.getState().chats.map((chat) => chat.id)).toEqual([blank.id, second]);
  });

  it("asks about the open note in that note's chat, never in another note's", () => {
    const store = useLayoutStore.getState();
    store.startChat(blank.id, about(paneA.fileId, "first"));
    store.setPaneA({ fileId: "lecture-8", fileType: "note" });
    store.setRightPanelTab("ai");
    expect(useLayoutStore.getState().chats).toHaveLength(2);
    expect(useLayoutStore.getState().chatId).not.toBe(blank.id);
    store.setPaneA(paneA);
    store.openRightPanelTab("ai");
    expect(useLayoutStore.getState()).toMatchObject({ chatId: blank.id, rightPanelOpen: true });
    store.openRightPanelTab("ai");
    expect(useLayoutStore.getState().rightPanelOpen).toBe(false);
  });

  it("closes the tab of a chat deleted from the chat list", () => {
    const store = useLayoutStore.getState();
    store.startChat(blank.id, about(paneA.fileId, "first"));
    store.setRightPanelTab("ai");
    store.closeChat("first");
    expect(sideTabs(useLayoutStore.getState())).toEqual([paneB.fileId]);
    expect(useLayoutStore.getState()).toMatchObject({ rightPanelTab: "file", paneB });
  });

  it("keeps a chat and the tool in use for people who had fixed tools", () => {
    const { merge } = useLayoutStore.persist.getOptions();
    const merged = merge?.({ paneA, sideFiles: [], rightPanelTab: "tasks" }, useLayoutStore.getInitialState());
    expect(merged).toMatchObject({ openTools: ["tasks"], rightPanelTab: "tasks", chats: [{ notes: [] }] });
  });
});
