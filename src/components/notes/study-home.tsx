"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowRightIcon } from "@heroicons/react/24/outline";
import ProcessingFilesCard from "@/components/canvas/processing-files-card";
import PaneEmptyState from "@/components/editor/pane-empty-state";
import { dateLocale } from "@/lib/i18n/date-locale";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { shortEditedLabel } from "@/lib/notes/mobile-outline";
import useNoteTreeStore from "@/lib/notes/state/tree";
import { applyTreeView, editedTime, topLevelAncestor } from "@/lib/notes/tree-view";
import { ROOT_ID, type TreeItemModel, type TreeModel } from "@/lib/notes/types/tree";
import { inferFileType } from "@/lib/notes/utils/file-spec";
import { isRtlLocale } from "@/locales";
import { displayTitle, useOpenLibraryItem } from "./library-item";
import { useTreeViewSettings } from "./sidebar/use-tree-view-settings";

type Edit = { item: TreeItemModel; time: number };

function isFolder(item: TreeItemModel) {
  return item.isFolder && !item.data?.bundle;
}

// a closed folder carries the newest edit inside it. once loaded, use its
// actual children instead, since the latest file may have moved or been deleted
function lastEdit(tree: TreeModel, id: string): Edit | null {
  const item = tree.items[id];
  if (!item?.data) return null;
  if (isFolder(item) && item.childrenLoaded) {
    let newest: Edit | null = null;
    for (const child of item.children) {
      const edit = lastEdit(tree, child);
      if (edit && (!newest || edit.time > newest.time)) newest = edit;
    }
    return newest;
  }
  const time = editedTime(item.data);
  return time ? { item, time } : null;
}

export default function StudyHome({ compact = false }: { compact?: boolean }) {
  const { t, activeLocale } = useI18n();
  const { view } = useTreeViewSettings();
  const tree = useNoteTreeStore((s) => s.tree);
  const generation = useNoteTreeStore((s) => s.generation);
  const openItem = useOpenLibraryItem(compact ? "mobile" : "desktop");
  const headingId = useId();
  const [now] = useState(() => Date.now());
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), [generation]);

  const visible = (source: TreeModel) =>
    applyTreeView(source, { ...view, sort: "name" }, { activeId: null, revealFinished: false }).tree;
  const library = visible(tree);
  const [lead] = library.items[ROOT_ID].children
    .flatMap((root) => {
      const edit = lastEdit(library, root);
      return edit ? [{ ...edit, root }] : [];
    })
    .sort((a, b) => b.time - a.time);

  const resume = async ({ item, time, root }: Edit & { root: string }) => {
    if (opening) return;
    setError("");
    setOpening(true);
    const controller = new AbortController();
    request.current = controller;
    // only read a closed branch after a click. loadChildren shares the tree's
    // pending reads, and doesn't expand folders or write view preferences
    while (isFolder(item)) {
      await useNoteTreeStore.getState().loadChildren(item.id);
      const current = useNoteTreeStore.getState();
      if (controller.signal.aborted || current.generation !== generation) return;
      if (!current.tree.items[item.id]?.childrenLoaded) {
        if (!current.error) setError(t("Failed to load folder contents"));
        setOpening(false);
        return;
      }
      const updated = visible(current.tree);
      const next = lastEdit(updated, item.id);
      if (!next || next.time < time || topLevelAncestor(updated, item.id) !== root) {
        setError(t("The latest edit in {folder} is no longer available. Choose another note.", {
          folder: displayTitle(library.items[root], t("Untitled")),
        }));
        setOpening(false);
        return;
      }
      item = next.item;
    }
    openItem(item);
    setOpening(false);
  };

  if (!lead && !error) return compact ? null : <PaneEmptyState pane="A" />;
  const title = (item: TreeItemModel) => displayTitle(item, t("Untitled"));
  const Heading = compact ? "h2" : "h1";
  const age = (time: number) => {
    const minutes = Math.floor((now - time) / 60_000);
    if (minutes < 1) return t("now");
    if (minutes >= 1440 || !Intl.RelativeTimeFormat.supportedLocalesOf(activeLocale).length) return shortEditedLabel(time, now, dateLocale(activeLocale), t);
    const relative = new Intl.RelativeTimeFormat(dateLocale(activeLocale), { style: "short" });
    return minutes < 60 ? relative.format(-minutes, "minute") : relative.format(-Math.floor(minutes / 60), "hour");
  };
  const action = (item: TreeItemModel) => {
    if (isFolder(item)) return t("Open latest edit");
    const data = item.data;
    const note = data?.bundle
      ? !!data.bundle.noteId
      : inferFileType(data?.title, data?.mimeType, data?.s3Key) === "note";
    return note ? t("Open note") : t("Open");
  };

  return (
    <div
      dir={isRtlLocale(activeLocale) ? "rtl" : "ltr"}
      className={compact ? "shrink-0 border-b border-border-subtle px-4 py-2" : "flex h-full flex-col items-center justify-center gap-6 overflow-y-auto px-6 py-10"}
    >
      {!compact && <ProcessingFilesCard />}
      {lead && (
        <section aria-label={t("Continue studying")} className={compact ? "" : "w-full max-w-md"}>
          {!compact && <p className="mb-2 text-sm text-text-secondary">{t("Continue studying")}</p>}
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <Heading
                id={headingId}
                title={title(lead.item)}
                className={`text-base font-semibold text-text ${compact ? "truncate" : "line-clamp-2 wrap-anywhere"}`}
              >
                <bdi>{title(lead.item)}</bdi>
              </Heading>
              <p className="flex gap-1.5 text-sm text-text-secondary">
                {lead.item.id !== lead.root && (
                  <>
                    <bdi className="truncate">{title(library.items[lead.root])}</bdi>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <time dateTime={new Date(lead.time).toISOString()} className="shrink-0 tabular-nums">{age(lead.time)}</time>
              </p>
            </div>
            <button
              type="button"
              className="inline-flex min-h-11 max-w-1/2 shrink-0 items-center justify-center gap-2 rounded-radius-lg bg-action px-4 py-2 text-sm font-semibold text-on-action hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent active:opacity-80 aria-disabled:cursor-wait"
              aria-disabled={opening}
              aria-describedby={headingId}
              onClick={() => void resume(lead)}
            >
              <span aria-live="polite" className="wrap-anywhere">{opening ? t("Finding files...") : action(lead.item)}</span>
              <ArrowRightIcon className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
            </button>
          </div>
        </section>
      )}
      {error && <p role="alert" className={`text-sm wrap-anywhere text-error-700 dark:text-error-300 ${compact ? "mt-2" : ""}`}>{error}</p>}
    </div>
  );
}
