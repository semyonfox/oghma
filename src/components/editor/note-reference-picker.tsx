"use client";

import SheetHandle from "@/components/navigation/sheet-handle";
import useSwipeDismiss from "@/components/navigation/use-swipe-dismiss";

import { useEffect, useId, useRef, useState } from "react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import { z } from "zod";
import useI18n from "@/lib/notes/hooks/use-i18n";

const noteOption = z.object({
  id: z.uuid(),
  title: z.string().nullish(),
  isFolder: z.boolean(),
  s3Key: z.string().nullish(),
});
export type NoteOption = z.infer<typeof noteOption>;

export default function NoteReferencePicker({
  currentNoteId,
  textOnly,
  onPick,
  onClose,
}: {
  currentNoteId?: string;
  textOnly?: boolean;
  onPick: (note: NoteOption, signal: AbortSignal) => void | Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const swipe = useSwipeDismiss({ open: true, onClose });
  const id = useId();
  const [query, setQuery] = useState("");
  const [notes, setNotes] = useState<NoteOption[] | null>(null);
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const selection = useRef<AbortController | null>(null);
  const options = notes?.filter(
    (note) => !note.isFolder && note.id !== currentNoteId && (!textOnly || !note.s3Key),
  );
  const active = options?.[index];

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const params = new URLSearchParams({
            fields: "id,title,isFolder,s3Key",
            limit: "200",
            q: query.trim(),
          });
          const response = await fetch(`/api/notes?${params}`, { signal: controller.signal });
          if (!response.ok) {
            if (!controller.signal.aborted) setFailed(true);
            return;
          }
          const results = noteOption.array().parse(await response.json());
          if (!controller.signal.aborted) setNotes(results);
        } catch {
          if (!controller.signal.aborted) setFailed(true);
        }
      },
      query ? 150 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  useEffect(() => () => selection.current?.abort(), []);
  useEffect(() => {
    if (active) document.getElementById(`${id}-${index}`)?.scrollIntoView({ block: "nearest" });
  }, [active, id, index]);

  async function select(note: NoteOption) {
    if (selection.current) return;
    const controller = new AbortController();
    selection.current = controller;
    setSelecting(true);
    setFailed(false);
    try {
      await onPick(note, controller.signal);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
    if (!controller.signal.aborted) setSelecting(false);
    selection.current = null;
  }

  return (
    <div
      {...swipe}
      className="rounded-radius-lg border border-border bg-surface-elevated p-2"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <SheetHandle />
      <div data-sheet-drag className="min-h-11 touch-none select-none flex items-center gap-1">
        <input
          autoFocus
          role="combobox"
          aria-label={t("exam.search_notes")}
          placeholder={t("exam.search_notes")}
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={id}
          aria-activedescendant={active ? `${id}-${index}` : undefined}
          value={query}
          readOnly={selecting}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
            setNotes(null);
            setFailed(false);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || selecting) return;
            if (event.key === "Enter") {
              event.preventDefault();
              if (active) void select(active);
            }
            if (options?.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
              event.preventDefault();
              setIndex(
                Math.max(0, Math.min(options.length - 1, index + (event.key === "ArrowDown" ? 1 : -1))),
              );
            }
          }}
          className="min-h-11 min-w-0 flex-1 rounded-radius-md border border-border bg-background px-3 text-base text-text outline-none focus:border-accent md:text-sm"
        />
        <button
          type="button"
          className="grid size-11 shrink-0 place-items-center rounded-radius-md text-text-secondary hover:bg-subtle hover:text-text"
          onClick={onClose}
          aria-label={t("Close menu")}
        >
          <XMarkIcon className="size-5" />
        </button>
      </div>
      {failed ? (
        <p role="alert" className="px-3 py-2 text-sm text-error-700 dark:text-error-300">
          {t("Could not read the note. Try again.")}
        </p>
      ) : selecting || !options ? (
        <p role="status" className="px-3 py-2 text-sm">
          {t("Loading...")}
        </p>
      ) : (
        !options.length && <p className="px-3 py-2 text-sm text-text-secondary">{t("No matching notes")}</p>
      )}
      <div
        id={id}
        role="listbox"
        aria-label={t("exam.search_notes")}
        className="mt-1 max-h-[min(16rem,35dvh)] overflow-y-auto overscroll-contain"
      >
        {options?.map((note, i) => (
          <button
            type="button"
            role="option"
            key={note.id}
            id={`${id}-${i}`}
            aria-selected={i === index}
            tabIndex={-1}
            disabled={selecting}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void select(note)}
            className="block min-h-11 w-full truncate rounded-radius-md px-3 text-start text-sm text-text-secondary hover:bg-subtle aria-selected:bg-subtle-hover aria-selected:text-text"
          >
            {note.title || t("Untitled")}
          </button>
        ))}
      </div>
    </div>
  );
}
