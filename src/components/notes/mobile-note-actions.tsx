"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  DocumentDuplicateIcon,
  FolderIcon,
  FolderArrowDownIcon,
  PencilIcon,
  SparklesIcon,
  StarIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import MobileSheet from "@/components/navigation/mobile-sheet";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useNoteStore from "@/lib/notes/state/note";
import useNoteTreeStore from "@/lib/notes/state/tree";
import { NOTE_PINNED } from "@/lib/notes/types/meta";
import { wouldCreateTreeCycle } from "@/lib/notes/state/tree-cycle";
import { SheetAction, SheetButtons, SheetNameForm } from "./sheet-parts";
import { useSidebarActions } from "./sidebar/use-sidebar-actions";

const noop = () => {};
export default function MobileNoteActions({
  noteId,
  title,
  onClose,
  children,
}: {
  noteId: string | null;
  title?: string;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const pathname = usePathname();
  const tree = useNoteTreeStore((s) => s.tree);
  const item = noteId ? tree.items[noteId] : undefined;
  const [mode, setMode] = useState<"actions" | "rename" | "move">("actions");
  const [name, setName] = useState("");
  const [destination, setDestination] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<string[] | null>(null);
  const {
    handleDeleteRequest,
    handleDeleteConfirm,
    handleTogglePin,
    handleOpenInAIChat,
    handleDuplicate,
  } = useSidebarActions({
    activeId: pathname?.startsWith("/notes/") ? pathname.split("/")[2] : null,
    deleteConfirmTarget: deleteTarget,
    setDeleteConfirmTarget: setDeleteTarget,
    setSelectionAnchorId: noop,
    onDeleteSelectionCleared: noop,
  });
  useEffect(() => {
    setMode("actions");
    setError("");
    setDeleteTarget(null);
    setDestination([]);
  }, [noteId]);
  const folderId = destination.at(-1) ?? "root";
  const loadChildren = useNoteTreeStore((s) => s.loadChildren);
  const loading = useNoteTreeStore((s) => s.loadingChildren.has(folderId));
  useEffect(() => {
    if (noteId && mode === "move")
      void loadChildren(folderId === "root" ? null : folderId);
  }, [folderId, mode, noteId, loadChildren]);
  const close = () => {
    if (!busy) onClose();
  };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    const attempt = async () => {
      await action();
      onClose();
    };
    await attempt()
      .catch(() => {
        setError(t("Could not complete that action. Please try again."));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const heading = deleteTarget
    ? t("Move to Trash")
    : mode === "rename"
      ? t("Rename")
      : mode === "move"
        ? t("Move to folder")
        : title || item?.data?.title || t("Note options");
  return (
    <MobileSheet open={noteId !== null} onClose={close} closeDisabled={busy} swipeDisabled={deleteTarget !== null} dirty={mode === "rename" && name !== (title || item?.data?.title || "")} title={heading}>
      {error && (
        <p
          role="alert"
          className="mb-3 rounded-lg bg-error-500/10 p-3 text-sm text-error-700 dark:text-error-300"
        >
          {error}
        </p>
      )}
      {deleteTarget ? (
        <div className="p-2">
          <p className="mb-5 text-text-secondary">
            <span className="font-medium">
              {item?.data?.title || title || t("Untitled")}
            </span>
            <br />
            {t("You can restore this from Trash.")}
          </p>
          <SheetButtons
            danger
            label={t("Move to Trash")}
            busy={busy}
            onCancel={() => setDeleteTarget(null)}
            onConfirm={() => void run(handleDeleteConfirm)}
          />
        </div>
      ) : mode === "rename" ? (
        <SheetNameForm
          name={name}
          onChange={setName}
          label={t(busy ? "Saving..." : "Save")}
          busy={busy}
          onCancel={() => setMode("actions")}
          onSubmit={() => {
            if (!noteId || !name.trim()) return;
            void run(async () => {
              await useNoteStore.getState().mutateNote(noteId, { title: name.trim() });
            });
          }}
        />
      ) : mode === "move" ? (
        <div>
          <SheetAction
            icon={ArrowLeftIcon}
            disabled={!destination.length || busy}
            onClick={() => setDestination((path) => path.slice(0, -1))}
          >
            <span className="truncate">
              {folderId === "root" ? t("Notes") : tree.items[folderId]?.data?.title || t("Folder")}
            </span>
          </SheetAction>
          <div className="my-2 max-h-64 overflow-y-auto border-y border-border-subtle">
            {loading ? (
              <p role="status" className="p-4 text-sm text-text-tertiary">
                {t("Loading...")}
              </p>
            ) : (
              (tree.items[folderId]?.children ?? [])
                .filter(
                  (id) =>
                    tree.items[id]?.isFolder &&
                    noteId &&
                    !wouldCreateTreeCycle(tree, noteId, id),
                )
                .map((id) => (
                  <SheetAction key={id} icon={FolderIcon} iconClass="text-accent" disabled={busy} onClick={() => setDestination((path) => [...path, id])}>
                    <span className="min-w-0 flex-1 truncate">{tree.items[id].data?.title || t("Folder")}</span>
                    <ChevronRightIcon className="h-4 w-4" aria-hidden="true" />
                  </SheetAction>
                ))
            )}
          </div>
          <div className="p-2">
            <SheetButtons
              label={t("Move here")}
              busy={busy}
              disabled={
                busy ||
                loading ||
                !tree.items[folderId]?.childrenLoaded ||
                (item?.data?.pid || "root") === folderId
              }
              onCancel={() => setMode("actions")}
              onConfirm={() => {
                if (!noteId) return;
                void run(() =>
                  useNoteTreeStore.getState().moveItem({
                    noteId,
                    expectedParentId: item?.data?.pid || null,
                    parentId: folderId === "root" ? null : folderId,
                  }),
                );
              }}
            />
          </div>
        </div>
      ) : (
        <div aria-busy={busy}>
          {children}
          <SheetAction
            icon={PencilIcon}
            disabled={busy}
            onClick={() => {
              setName(item?.data?.title || title || "");
              setMode("rename");
            }}
          >
            {t("Rename")}
          </SheetAction>
          <SheetAction icon={FolderArrowDownIcon} disabled={busy || !item} onClick={() => setMode("move")}>
            {t("Move to folder")}
          </SheetAction>
          <SheetAction
            icon={StarIcon}
            disabled={busy || !item}
            onClick={() => noteId && void run(() => handleTogglePin(noteId))}
          >
            {t(item?.data?.pinned === NOTE_PINNED.PINNED ? "Unpin" : "Pin")}
          </SheetAction>
          {!item?.isFolder && (
            <SheetAction
              icon={DocumentDuplicateIcon}
              disabled={busy}
              onClick={() => noteId && void run(() => handleDuplicate(noteId))}
            >
              {t("Duplicate")}
            </SheetAction>
          )}
          <SheetAction
            icon={SparklesIcon}
            disabled={busy}
            onClick={() => {
              if (!noteId) return;
              handleOpenInAIChat(noteId, item?.data, !!item?.isFolder);
              onClose();
            }}
          >
            {t("Open AI chat")}
          </SheetAction>
          <div className="my-2 border-t border-border-subtle" />
          <SheetAction danger icon={TrashIcon} disabled={busy} onClick={() => noteId && handleDeleteRequest(noteId)}>
            {t("Move to Trash")}
          </SheetAction>
          {busy && (
            <p className="px-3 py-2 text-sm text-text-tertiary" role="status">
              {t("Loading...")}
            </p>
          )}
        </div>
      )}
    </MobileSheet>
  );
}
