import React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import useNoteTreeStore from "@/lib/notes/state/tree";
import { publishWorkspaceInvalidation } from "@/lib/notes/workspace-invalidation";
import useNoteStore from "@/lib/notes/state/note";
import useLayoutStore from "@/lib/notes/state/layout";
import useContextMenuStore from "@/lib/notes/state/context-menu";
import { buildFileSpec } from "@/lib/notes/utils/file-spec";
import { NOTE_PINNED } from "@/lib/notes/types/meta";
import { NoteModel } from "@/lib/notes/types/note";
import { getTopLevelSelectedIds, treeItemContainsId } from "./selection-utils";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { wouldCreateTreeCycle } from "@/lib/notes/state/tree-cycle";
import type {
  DraggingPosition,
  TreeItem as ComplexTreeItem,
  TreeItemIndex,
} from "react-complex-tree";
import { isRecord } from "@/lib/utils/is-record";

function notifyTrashChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("notes:trash-changed"));
  }
}

async function readDuplicateSource(id: string) {
  const original = useNoteTreeStore.getState().tree.items[id];
  const noteAPI = useNoteStore.getState().noteAPI;
  if (!original?.data || !noteAPI) throw new Error("Note unavailable");
  // tree rows carry no content, so copy the stored note. its response
  // has no parent, which is why placement comes from the tree row
  const source = await noteAPI.find(id, { deduplicate: false });
  // an uploaded file's object belongs to the original; an empty note
  // with its name would not be a copy
  if (!source || source.isFolder || source.s3Key) {
    throw new Error("Note cannot be duplicated");
  }
  return {
    title: source.title,
    content: source.content || "\n",
    pid: original.data.pid,
  };
}

export function useSidebarActions(deps: {
  deleteConfirmTarget: string[] | null;
  setDeleteConfirmTarget: (ids: string[] | null) => void;
  activeId: string | null;
  setSelectionAnchorId: (id: string | null) => void;
  onDeleteSelectionCleared: () => void;
}) {
  const {
    setDeleteConfirmTarget,
    deleteConfirmTarget,
    activeId,
    setSelectionAnchorId,
    onDeleteSelectionCleared,
  } = deps;
  const router = useRouter();
  const { t } = useI18n();

  const {
    tree,
    moveItem,
    mutateItem,
    initLoaded,
    genNewId,
    loadChildren,
    expandedIds,
    setExpandedIds,
    selectedIds,
    setSelectedIds,
    setRenamingId,
    refreshTree,
    refreshChildren,
  } = useNoteTreeStore();
  const { createNote, createFolder, mutateNote, removeNote } = useNoteStore();

  const revealCreatedItem = async (itemId: string, parentId: string) => {
    if (parentId !== "root") {
      const newExpandedIds = new Set(expandedIds);
      newExpandedIds.add(parentId);
      setExpandedIds(newExpandedIds);
      await mutateItem(parentId, { isExpanded: true });
      // a collapsed folder that was never read only holds the new child;
      // read the branch so its existing notes appear alongside it
      if (!useNoteTreeStore.getState().tree.items[parentId]?.childrenLoaded) {
        await loadChildren(parentId);
      }
    }
    setRenamingId(itemId);
  };

  const createNoteIn = async (parentId: string) => {
    const newId = genNewId();
    const pid = parentId === "root" ? undefined : parentId;
    const newNote = await createNote({
      id: newId,
      title: t("Untitled"),
      content: "\n",
      pid,
    });
    if (newNote) {
      await revealCreatedItem(newId, parentId);
      router.push(`/notes/${newId}`);
    }
  };

  const createFolderIn = async (parentId: string) => {
    const pid = parentId === "root" ? undefined : parentId;
    const newFolder = await createFolder(pid);
    if (newFolder) {
      await revealCreatedItem(newFolder.id, parentId);
    }
  };

  const uploadFile = async (file: File) => {
    const formData = new FormData();
    formData.append("file", file);

    const uploadRes = await fetch("/api/upload", {
      method: "POST",
      body: formData,
    });

    if (!uploadRes.ok) {
      throw new Error("upload failed");
    }

    const data: unknown = await uploadRes.json();
    if (!isRecord(data) || typeof data.noteId !== "string") {
      throw new Error("upload response did not include a note ID");
    }
    return data.noteId;
  };

  const handleUploadFiles = async (files: File[]) => {
    let firstNoteId: string | null = null;

    for (const file of files) {
      try {
        const noteId = await uploadFile(file);
        if (!firstNoteId) firstNoteId = noteId;
      } catch {
        toast.error(t("Failed to upload {filename}", { filename: file.name }));
      }
    }

    if (firstNoteId) {
      // The upload endpoint publishes the source note before its background
      // extraction begins. Merge the root branch once for the whole batch so
      // the sidebar reflects that immediately without a full-tree reset.
      const userId = useNoteTreeStore.getState().ownerUserId;
      if (userId) publishWorkspaceInvalidation(userId, "tree");
      await refreshChildren(null);
      router.push(`/notes/${firstNoteId}`);
    }
  };

  const requestDelete = (ids: string[]) => {
    if (!initLoaded) toast.error(t("Please wait for notes to load"));
    else if (ids.length > 0) setDeleteConfirmTarget(ids);
  };

  const handleDeleteConfirm = async () => {
    const ids = deleteConfirmTarget;
    if (!ids) return;
    setDeleteConfirmTarget(null);

    // an open note can be deleted before the tree has loaded its folder
    const idsToDelete = ids.length === 1 ? ids : getTopLevelSelectedIds(ids, tree);
    const deletedIds: string[] = [];
    let failedCount = 0;
    for (const id of idsToDelete) {
      try {
        await removeNote(id);
        deletedIds.push(id);
      } catch {
        failedCount += 1;
      }
    }
    const wasDeleted = (id: string) =>
      deletedIds.some((deletedId) => deletedId === id || treeItemContainsId(tree, deletedId, id));
    const deletedCount = deletedIds.length;

    if (deletedCount > 0) notifyTrashChanged();
    if (failedCount === 0) {
      setSelectedIds(new Set());
      onDeleteSelectionCleared();
      if (activeId && wasDeleted(activeId)) router.push("/notes");
      return;
    }
    toast.error(
      deletedCount > 0
        ? t("Moved {deletedCount} items to Trash. Failed to move {failedCount} items.", { deletedCount, failedCount })
        : t("Could not complete that action. Please try again."),
    );
    if (ids.length === 1) return;
    setSelectedIds(new Set(ids.filter((id) => !wasDeleted(id))));
    await refreshTree();
  };

  const handleDuplicate = async (id: string) => {
    try {
      const copy = await readDuplicateSource(id);
      const newId = genNewId();
      const newNote = await createNote({
        id: newId,
        title: t("{title} (Copy)", { title: copy.title }),
        content: copy.content,
        pid: copy.pid,
      });
      if (newNote) router.push(`/notes/${newId}`);
    } catch {
      toast.error(t("Failed to duplicate"));
    }
  };

  const handleTogglePin = async (id: string) => {
    const item = tree.items[id];
    if (!item?.data) return;
    const newPinned =
      item.data.pinned === NOTE_PINNED.PINNED
        ? NOTE_PINNED.UNPINNED
        : NOTE_PINNED.PINNED;
    await mutateNote(id, { pinned: newPinned });
  };

  const handleOpenInSplit = (id: string) => {
    const item = tree.items[id];
    if (!item?.data) return;
    const { setPaneB, setActivePane } = useLayoutStore.getState();
    setPaneB(buildFileSpec(item.data));
    setActivePane("B");
  };

  const handleOpenInAIChat = (id: string, nodeData: NoteModel | undefined, isFolder: boolean) => {
    const title = encodeURIComponent(
      nodeData?.title || (isFolder ? t("Folder") : t("Untitled")),
    );
    const param = isFolder
      ? `folderId=${id}&folderTitle=${title}`
      : `noteId=${id}&noteTitle=${title}`;
    router.push(`/chat?${param}`);
  };

  const handleItemContextMenu = (
    e: React.MouseEvent,
    itemId: string,
    isFolder: boolean,
    isPinned: boolean,
  ) => {
    e.preventDefault();
    const selectedGroup =
      selectedIds.has(itemId) && selectedIds.size > 1
        ? Array.from(selectedIds).filter((id) => id !== "root")
        : [itemId];

    if (selectedGroup.length === 1) {
      setSelectedIds(new Set([itemId]));
      setSelectionAnchorId(itemId);
    }

    useContextMenuStore
      .getState()
      .setOpenMenu(
        itemId,
        e.clientX,
        e.clientY,
        isFolder,
        isPinned,
        selectedGroup,
      );
  };

  const handleDrop = (
    draggedItems: ComplexTreeItem<NoteModel | undefined>[],
    target: DraggingPosition,
  ) => {
    if (draggedItems.length === 0) return;

    const currentTree = useNoteTreeStore.getState().tree;
    const dragId = draggedItems[0].index;
    if (typeof dragId !== "string") return;

    const sourceParentId = Object.keys(currentTree.items).find((id) =>
      currentTree.items[id].children.includes(dragId),
    );
    const destParentId =
      target.targetType === "item"
        ? target.targetItem
        : target.targetType === "between-items"
          ? target.parentItem
          : "root";
    if (!sourceParentId || typeof destParentId !== "string") return;
    if (wouldCreateTreeCycle(currentTree, dragId, destParentId)) return;

    void moveItem({
      noteId: dragId,
      expectedParentId: sourceParentId === "root" ? null : sourceParentId,
      parentId: destParentId === "root" ? null : destParentId,
    });
  };

  return {
    tree,
    initLoaded,
    expandedIds,
    setExpandedIds,
    loadChildren,
    mutateItem,
    mutateNote,
    handleExpandItem: (item: ComplexTreeItem<NoteModel | undefined>) => {
      const itemId = item.index;
      if (typeof itemId === "string") {
        mutateItem(itemId, { isExpanded: true });
        const treeItem = useNoteTreeStore.getState().tree.items[itemId];
        if (treeItem?.isFolder && !treeItem.childrenLoaded) {
          loadChildren(itemId);
        }
      }
    },
    handleCollapseItem: (item: ComplexTreeItem<NoteModel | undefined>) => {
      const itemId = item.index;
      if (typeof itemId === "string") {
        mutateItem(itemId, { isExpanded: false });
      }
    },
    onMissingItems: async (itemIds: TreeItemIndex[]) => {
      for (const itemId of itemIds) {
        if (typeof itemId === "string") {
          const item = useNoteTreeStore.getState().tree.items[itemId];
          if (item && item.isFolder && item.children.length === 0) {
            await loadChildren(itemId);
          }
        }
      }
    },
    createNoteIn,
    createFolderIn,
    handleUploadFiles,
    handleDeleteRequest: (id: string) => requestDelete([id]),
    handleBulkDeleteRequest: (ids: string[]) =>
      requestDelete(ids.filter((id) => id !== "root" && tree.items[id])),
    handleDeleteConfirm,
    handleDuplicate,
    handleTogglePin,
    handleOpenInSplit,
    handleOpenInAIChat,
    handleItemContextMenu,
    handleDrop,
  };
}
