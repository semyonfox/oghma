"use client";

import { useEffect, useRef, useState } from "react";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { isRecord } from "@/lib/utils/is-record";

export interface NoteOption {
  id: string;
  title?: string;
  isFolder?: boolean;
}

function noteOptionFrom(value: unknown): NoteOption | null {
  if (!isRecord(value) || typeof value.id !== "string") return null;
  return {
    id: value.id,
    title: typeof value.title === "string" ? value.title : undefined,
    isFolder: value.isFolder === true,
  };
}

function noteOptionsFrom(value: unknown): NoteOption[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(noteOptionFrom)
    .filter((note): note is NoteOption => note !== null);
}

interface NoteReferencePickerProps {
  currentNoteId?: string;
  onPick: (note: NoteOption) => void;
  onClose: () => void;
}

export default function NoteReferencePicker({
  currentNoteId,
  onPick,
  onClose,
}: NoteReferencePickerProps) {
  const { t } = useI18n();
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [noteOptions, setNoteOptions] = useState<NoteOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedOption, setSelectedOption] = useState(0);

  const search = query.trim().toLocaleLowerCase();
  const filteredNotes = noteOptions
    .filter((note) => !note.isFolder && note.id !== currentNoteId)
    .filter(
      (note) =>
        !search ||
        (note.title || "Untitled").toLocaleLowerCase().includes(search),
    )
    .slice(0, 12);
  const activeOption = filteredNotes[selectedOption];

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-option-index="${selectedOption}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedOption]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      const trimmed = query.trim();
      const params = trimmed
        ? `q=${encodeURIComponent(trimmed)}`
        : "limit=200";
      fetch(`/api/notes?${params}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error("Unable to load notes");
          const data: unknown = await response.json();
          return data;
        })
        .then((notes) => {
          if (!cancelled) setNoteOptions(noteOptionsFrom(notes));
        })
        .catch((error: unknown) => {
          if (
            !cancelled &&
            (!isRecord(error) || error.name !== "AbortError")
          ) {
            setNoteOptions([]);
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, query ? 150 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  return (
    <div
      className="sticky bottom-4 z-50 mx-auto w-[min(28rem,calc(100%-2rem))] rounded-radius-lg border border-border bg-surface-elevated p-2 shadow-float"
      role="dialog"
      aria-label="Reference a note"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <div className="flex items-center gap-1.5">
        <input
          autoFocus
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls="note-reference-options"
          aria-activedescendant={
            activeOption ? `note-reference-option-${selectedOption}` : undefined
          }
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelectedOption(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (!filteredNotes.length) return;
              setSelectedOption((index) =>
                Math.min(index + 1, filteredNotes.length - 1),
              );
            }
            if (event.key === "ArrowUp") {
              event.preventDefault();
              setSelectedOption((index) => Math.max(index - 1, 0));
            }
            if (event.key === "Enter" && activeOption) {
              event.preventDefault();
              onPick(activeOption);
            }
          }}
          placeholder="Search notes…"
          className="min-w-0 flex-1 rounded-radius-md border border-border-subtle bg-background px-3 py-2 text-sm text-text outline-none focus:border-accent"
        />
        <button
          type="button"
          onClick={onClose}
          className="flex h-9 w-9 items-center justify-center rounded-radius-md text-lg text-text-tertiary hover:bg-subtle hover:text-text"
          aria-label={t("Close")}
        >
          ×
        </button>
      </div>
      <div
        ref={listRef}
        id="note-reference-options"
        className="mt-1 max-h-64 overflow-y-auto"
        role="listbox"
      >
        {loading ? (
          <p role="status" className="px-3 py-4 text-sm text-text-tertiary">
            {t("Loading...")}
          </p>
        ) : filteredNotes.length ? (
          filteredNotes.map((note, index) => (
            <button
              key={note.id}
              id={`note-reference-option-${index}`}
              type="button"
              role="option"
              aria-selected={index === selectedOption}
              data-option-index={index}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPick(note)}
              className={`block w-full rounded-radius-sm px-3 py-2 text-left text-sm ${
                index === selectedOption
                  ? "atlas-raised text-text"
                  : "text-text-secondary hover:bg-subtle hover:text-text"
              }`}
            >
              {note.title || t("Untitled")}
            </button>
          ))
        ) : (
          <p className="px-3 py-4 text-sm text-text-tertiary">
            {t("No matching notes")}
          </p>
        )}
      </div>
    </div>
  );
}
