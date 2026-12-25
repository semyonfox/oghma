"use client";

import {
  Description,
  Dialog,
  DialogBackdrop,
  DialogPanel,
  DialogTitle,
} from "@headlessui/react";
import {
  ArrowPathIcon,
  ArrowUturnLeftIcon,
  DocumentIcon,
  FolderIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import Link from "next/link";
import { useEffect, useRef, useState, useEffectEvent } from "react";
import { toast } from "sonner";
import { z } from "zod";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useNoteTreeStore from "@/lib/notes/state/tree";
import { publishWorkspaceInvalidation } from "@/lib/notes/workspace-invalidation";

export interface TrashRoot {
  id: string;
  title: string;
  isFolder: boolean;
  deletedAt: string;
  purgeAt: string;
  originalPath: string[];
  descendantCount: number;
}

type PendingAction =
  | { kind: "delete"; item: TrashRoot }
  | { kind: "empty" }
  | null;

const shownInSchema = z.object({
  notes: z.array(z.object({ id: z.string(), title: z.string() })),
});
type ShowingNote = z.infer<typeof shownInSchema>["notes"][number];

const DAY_MS = 24 * 60 * 60 * 1000;
const TRASH_CHANGE_EVENT = "notes:trash-changed";
const SHOWN_IN_TIMEOUT_MS = 5_000;

function daysUntil(purgeAt: string) {
  return Math.max(0, Math.ceil((new Date(purgeAt).getTime() - Date.now()) / DAY_MS));
}

function formatDate(date: string, locale: string) {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return "";

  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(parsed);
}

function expiryTone(days: number) {
  if (days <= 3) {
    return "border-error-500/30 bg-error-500/10 text-error-700 dark:text-error-300";
  }
  if (days <= 7) {
    return "border-warning-500/30 bg-warning-500/10 text-warning-700 dark:text-warning-300";
  }
  return "border-border-subtle bg-subtle text-text-tertiary";
}

function notifyTrashChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(TRASH_CHANGE_EVENT));
  }
}

async function requestTrashAction(
  action: "restore" | "delete" | "empty",
  id?: string,
) {
  const response = await fetch("/api/trash", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(id ? { action, id } : { action }),
  });

  if (!response.ok) {
    throw new Error(`Trash action failed: ${response.status}`);
  }
  const userId = useNoteTreeStore.getState().ownerUserId;
  if (userId) publishWorkspaceInvalidation(userId, "tree");
}

async function fetchShowingNotes(id: string | null, signal: AbortSignal): Promise<ShowingNote[]> {
  const query = id ? `?id=${encodeURIComponent(id)}` : "";
  const response = await fetch(`/api/trash/shown-in${query}`, { cache: "no-store", signal });
  if (!response.ok) throw new Error(`Image check failed: ${response.status}`);
  return shownInSchema.parse(await response.json()).notes;
}

export default function TrashPage() {
  const { t, activeLocale } = useI18n();
  const refreshTree = useNoteTreeStore((state) => state.refreshTree);
  const [items, setItems] = useState<TrashRoot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  // live notes that lose an image, null until the check settles
  const [showingNotes, setShowingNotes] = useState<ShowingNote[] | null>(null);
  const checkRef = useRef<AbortController | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const restoreButtonRefs = useRef(new Map<string, HTMLButtonElement>());

  const loadItems = async () => {
    setLoading(true);
    setError(false);

    const run = async () => {
      const response = await fetch("/api/trash", { cache: "no-store" });
      if (!response.ok) throw new Error(`Failed to load trash: ${response.status}`);

      const data = (await response.json()) as { items?: TrashRoot[] };
      setItems(Array.isArray(data.items) ? data.items : []);
    };
    await run()
      .catch((loadError: unknown) => {
        console.error("Failed to load trash:", loadError);
        setError(true);
      })
      .finally(() => {
        setLoading(false);
      });
  };

  const loadItemsOnMount = useEffectEvent(() => void loadItems());
  useEffect(() => {
    loadItemsOnMount();
  }, []);

  const focusAfterRemoval = (itemId: string) => {
    const itemIndex = items.findIndex((item) => item.id === itemId);
    const nextItem = items[itemIndex + 1] ?? items[itemIndex - 1];

    window.requestAnimationFrame(() => {
      if (nextItem) {
        restoreButtonRefs.current.get(nextItem.id)?.focus();
        return;
      }
      headingRef.current?.focus();
    });
  };

  const handleRestore = async (item: TrashRoot) => {
    const itemTitle = item.title || t("Untitled");
    setBusyId(item.id);
    const run = async () => {
      await requestTrashAction("restore", item.id);
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      await refreshTree();
      setStatusMessage(`${t("Restore")}: ${itemTitle}`);
      toast.success(`${t("Restore")}: ${itemTitle}`);
      notifyTrashChanged();
      focusAfterRemoval(item.id);
    };
    await run()
      .catch((restoreError: unknown) => {
        console.error("Failed to restore trash item:", restoreError);
        toast.error(t("Could not complete that action. Please try again."));
        // another tab may have restored or purged it; show what is left
        void loadItems();
      })
      .finally(() => {
        setBusyId(null);
      });
  };

  const askToDelete = (action: NonNullable<PendingAction>) => {
    const check = new AbortController();
    checkRef.current?.abort();
    checkRef.current = check;
    setShowingNotes(null);
    setPendingAction(action);
    // the warning is advice, so a slow or failed check must not block the delete
    const timeout = window.setTimeout(() => check.abort(), SHOWN_IN_TIMEOUT_MS);
    void fetchShowingNotes(action.kind === "delete" ? action.item.id : null, check.signal)
      .catch((checkError: unknown) => {
        if (checkRef.current === check) console.error("Failed to check for shown images:", checkError);
        return [];
      })
      .then((notes) => {
        window.clearTimeout(timeout);
        if (checkRef.current === check) setShowingNotes(notes);
      });
  };

  const confirmPendingAction = async () => {
    if (!pendingAction) return;

    if (pendingAction.kind === "empty") {
      setBusyId("empty");
      const attempt = async () => {
        await requestTrashAction("empty");
        setItems([]);
        setStatusMessage(t("Empty Trash"));
        toast.success(t("Empty Trash"));
        notifyTrashChanged();
        window.requestAnimationFrame(() => headingRef.current?.focus());
      };
      await attempt()
        .catch((emptyError: unknown) => {
          console.error("Failed to empty trash:", emptyError);
          toast.error(t("Could not complete that action. Please try again."));
          void loadItems();
        })
        .finally(() => {
          setBusyId(null);
          setPendingAction(null);
        });
      return;
    }

    const { item } = pendingAction;
    const itemTitle = item.title || t("Untitled");
    setBusyId(item.id);
    const run = async () => {
      await requestTrashAction("delete", item.id);
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      setStatusMessage(`${t("Delete permanently")}: ${itemTitle}`);
      toast.success(`${t("Delete permanently")}: ${itemTitle}`);
      notifyTrashChanged();
      focusAfterRemoval(item.id);
    };
    await run()
      .catch((deleteError: unknown) => {
        console.error("Failed to permanently delete trash item:", deleteError);
        toast.error(t("Could not complete that action. Please try again."));
        void loadItems();
      })
      .finally(() => {
        setBusyId(null);
        setPendingAction(null);
      });
  };

  const isMutating = busyId !== null;
  const pendingItem = pendingAction?.kind === "delete" ? pendingAction.item : null;
  const pendingItemTitle = pendingItem?.title || t("Untitled");

  return (
    <section className="flex h-full min-h-0 flex-col bg-background" aria-labelledby="trash-heading">
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {statusMessage}
      </p>

      <header className="shrink-0 border-b border-border-subtle">
        <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between lg:h-14 lg:px-5 lg:py-0">
          <div className="min-w-0 lg:flex lg:items-center lg:gap-3">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-radius-md border border-border-subtle bg-surface text-text-tertiary">
                <TrashIcon className="h-4 w-4" aria-hidden="true" />
              </span>
              <h1
                ref={headingRef}
                id="trash-heading"
                tabIndex={-1}
                className="font-serif text-xl font-bold tracking-tight text-text outline-none"
              >
                {t("Trash")}
              </h1>
              {!loading && (
                <span
                  className="inline-flex min-w-5 items-center justify-center rounded-radius-sm bg-subtle px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-text-tertiary"
                  aria-label={t("Contains {count} items", { count: items.length })}
                >
                  {items.length}
                </span>
              )}
            </div>
            <p className="mt-1.5 text-sm text-text-tertiary lg:mt-0">
              {t("Items in Trash are permanently deleted after 30 days.")}
            </p>
          </div>

          <button
            type="button"
            onClick={() => askToDelete({ kind: "empty" })}
            disabled={loading || error || items.length === 0 || isMutating}
            title={items.length === 0 ? t("Trash is empty") : undefined}
            className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-radius-md px-2.5 text-sm font-medium text-error-700 dark:text-error-400 transition-colors lg:min-h-8 hover:bg-error-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error-500/50 disabled:cursor-not-allowed disabled:text-text-tertiary disabled:hover:bg-transparent"
          >
            {busyId === "empty" ? t("Loading...") : t("Empty Trash")}
          </button>
        </div>
      </header>

      <div className="obsidian-scrollbar mobile-dock-clearance min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        {loading ? (
          <div className="flex h-full min-h-48 items-center justify-center gap-2 text-sm text-text-tertiary" role="status">
            <ArrowPathIcon className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t("Loading...")}
          </div>
        ) : error ? (
          <div className="mx-auto flex max-w-md flex-col items-center py-16 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-radius-lg bg-subtle text-text-tertiary/70">
              <TrashIcon className="h-6 w-6" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-base font-semibold text-text-secondary">
              {t("Could not load Trash. Please try again.")}
            </h2>
            <button
              type="button"
              onClick={() => void loadItems()}
              className="mt-4 inline-flex min-h-11 items-center rounded-radius-md bg-subtle px-3 text-sm font-medium text-text-secondary transition-colors hover:bg-subtle-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              {t("Try again")}
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="mx-auto flex max-w-md flex-col items-center py-16 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-radius-lg border border-border-subtle bg-surface text-text-tertiary/60">
              <TrashIcon className="h-7 w-7" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-base font-semibold text-text">
              {t("Trash is empty")}
            </h2>
            <p className="mt-1 max-w-sm text-sm leading-6 text-text-tertiary">
              {t("Deleted notes and folders will appear here for 30 days.")}
            </p>
            <Link
              href="/notes"
              className="mt-5 inline-flex min-h-11 items-center rounded-radius-md bg-surface border border-border px-3 text-sm font-medium text-text transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              {t("Notes")}
            </Link>
          </div>
        ) : (
          <ul className="mx-auto flex max-w-3xl flex-col gap-1.5" aria-label={t("Trash")}>
            {items.map((item) => {
              const isBusy = busyId === item.id;
              const itemTitle = item.title || t("Untitled");
              const path = item.originalPath.filter(Boolean).join(" / ");
              const days = daysUntil(item.purgeAt);
              const expiryLabel =
                days === 0
                  ? t("Expires today")
                  : days === 1
                    ? t("Expires tomorrow")
                    : t("Permanently deleted in {days} days", { days });

              return (
                <li
                  key={item.id}
                  className={`group flex flex-col gap-2 rounded-radius-lg border border-border-subtle bg-surface px-3 py-2 transition-[border-color,background-color,opacity,transform] duration-150 motion-reduce:transition-none sm:flex-row sm:items-center sm:gap-3 ${
                    isBusy
                      ? "pointer-events-none translate-y-0.5 opacity-60"
                      : "hover:border-accent/25 hover:bg-surface"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-radius-md bg-subtle text-text-tertiary">
                      {item.isFolder ? (
                        <FolderIcon className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <DocumentIcon className="h-4 w-4" aria-hidden="true" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-semibold text-text" title={itemTitle}>
                        {itemTitle}
                      </h2>
                      <p className="flex min-w-0 items-center gap-x-2 text-xs text-text-tertiary">
                        <time className="shrink-0" dateTime={item.deletedAt}>
                          {formatDate(item.deletedAt, activeLocale)}
                        </time>
                        {item.isFolder && item.descendantCount > 0 && (
                          <span className="shrink-0 before:mr-2 before:text-border before:content-['•']">
                            {t("Contains {count} items", {
                              count: item.descendantCount,
                            })}
                          </span>
                        )}
                        {path && (
                          <span
                            className="min-w-0 truncate before:mr-2 before:text-border before:content-['•']"
                            title={path}
                          >
                            {path}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex min-w-0 items-center justify-between gap-1.5 sm:ml-auto sm:justify-end sm:gap-2">
                    <span
                      className={`min-w-0 truncate rounded-full border px-1.5 py-0.5 text-[11px] sm:px-2 sm:text-xs font-medium tabular-nums ${expiryTone(days)}`}
                    >
                      {expiryLabel}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        ref={(element) => {
                          if (element) {
                            restoreButtonRefs.current.set(item.id, element);
                          } else {
                            restoreButtonRefs.current.delete(item.id);
                          }
                        }}
                        type="button"
                        onClick={() => void handleRestore(item)}
                        disabled={isMutating}
                        aria-label={`${t("Restore")}: ${itemTitle}`}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-radius-md bg-action px-3 text-sm sm:min-h-8 sm:px-2.5 font-semibold text-on-action transition-colors hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-wait disabled:opacity-50"
                      >
                        {isBusy ? (
                          <ArrowPathIcon className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <ArrowUturnLeftIcon className="h-4 w-4" aria-hidden="true" />
                        )}
                        {t("Restore")}
                      </button>
                      <button
                        type="button"
                        onClick={() => askToDelete({ kind: "delete", item })}
                        disabled={isMutating}
                        aria-label={`${t("Delete permanently")}: ${itemTitle}`}
                        title={`${t("Delete permanently")}: ${itemTitle}`}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-radius-md text-text-tertiary sm:h-8 sm:w-8 transition-colors hover:bg-error-500/10 hover:text-error-700 dark:hover:text-error-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error-500/50 disabled:cursor-wait disabled:opacity-50"
                      >
                        <TrashIcon className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <Dialog
        open={pendingAction !== null}
        onClose={() => {
          if (!isMutating) setPendingAction(null);
        }}
        role="alertdialog"
        initialFocus={cancelButtonRef}
        className="relative z-[10000]"
      >
        <DialogBackdrop className="fixed inset-0 bg-black/55 backdrop-blur-[2px]" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="w-full max-w-md rounded-radius-lg border border-border bg-surface-overlay p-5 shadow-float">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-radius-md bg-error-500/10 text-error-700 dark:text-error-400">
                <TrashIcon className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <DialogTitle className="text-base font-semibold text-text">
                  {pendingAction?.kind === "empty" ? t("Empty Trash?") : t("Delete permanently?")}
                </DialogTitle>
                {pendingItem && (
                  <p className="mt-1 truncate text-sm font-medium text-text-secondary" title={pendingItemTitle}>
                    {pendingItemTitle}
                  </p>
                )}
              </div>
            </div>

            <Description as="div" className="mt-4 space-y-2 text-sm leading-6 text-text-secondary">
              {pendingAction?.kind === "empty" ? (
                <>
                  <p className="font-medium text-text-secondary">
                    {t("Contains {count} items", { count: items.length })}
                  </p>
                  <p>{t("All items in Trash will be permanently deleted. This cannot be undone.")}</p>
                </>
              ) : (
                <>
                  {pendingItem?.isFolder && pendingItem.descendantCount > 0 && (
                    <p className="font-medium text-text-secondary">
                      {t("Contains {count} items", {
                        count: pendingItem.descendantCount,
                      })}
                    </p>
                  )}
                  <p>{t("This item will be permanently deleted. This cannot be undone.")}</p>
                </>
              )}
              <div aria-live="polite">
                {showingNotes !== null && showingNotes.length > 0 && (
                  <div className="rounded-radius-md border border-warning-500/30 bg-warning-500/10 px-3 py-2 text-warning-700 dark:text-warning-300">
                    <p className="font-medium">{t("These notes still show an image you are deleting:")}</p>
                    {/* half a line short, so a longer list looks cut off */}
                    <ul className="obsidian-scrollbar mt-1 max-h-33 list-disc overflow-y-auto pl-5">
                      {showingNotes.map((note) => (
                        <li key={note.id} className="break-words">
                          {note.title || t("Untitled")}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </Description>

            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                ref={cancelButtonRef}
                type="button"
                onClick={() => setPendingAction(null)}
                disabled={isMutating}
                className="min-h-11 rounded-radius-md px-3 text-sm font-medium text-text-secondary transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-wait disabled:opacity-50"
              >
                {t("Cancel")}
              </button>
              <button
                type="button"
                onClick={() => void confirmPendingAction()}
                disabled={isMutating || showingNotes === null}
                className="min-h-11 rounded-radius-md bg-error-600 px-3 text-sm font-semibold text-text-on-primary transition-colors hover:bg-error-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error-400 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-wait disabled:opacity-50"
              >
                {isMutating
                  ? t("Loading...")
                  : pendingAction?.kind === "empty"
                    ? t("Empty Trash")
                    : t("Delete permanently")}
              </button>
            </div>
          </DialogPanel>
        </div>
      </Dialog>
    </section>
  );
}
