import type { ComponentProps } from "react";
import type { SourceAnchor } from "@/lib/study-map/types";

export const inputClass =
  "min-h-11 w-full rounded-radius-md border border-border-subtle bg-surface px-3 py-2 text-base text-text placeholder:text-text-tertiary focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-50 sm:text-sm";
export const buttonClass =
  "inline-flex min-h-11 items-center justify-center rounded-radius-md border border-border bg-surface px-3 py-2 text-sm font-medium text-text hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";
export const primaryClass =
  "inline-flex min-h-11 items-center justify-center rounded-radius-md bg-action px-4 py-2 text-sm font-semibold text-on-action hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

/** a labelled box in the paper editor */
export function Field({ label, ...input }: { label: string } & ComponentProps<"input">) {
  return (
    <label className="space-y-1 text-sm text-text-secondary">
      {label}
      <input className={inputClass} {...input} />
    </label>
  );
}

export function withTicked(ids: string[], id: string, ticked: boolean): string[] {
  return ticked ? [...new Set([...ids, id])] : ids.filter((value) => value !== id);
}

export function marks(value: number | null): string {
  return value === null
    ? "Unknown"
    : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function sourceLocation(source: SourceAnchor): string {
  return source.page === null
    ? `Line ${source.line}`
    : `Page ${source.page}, line ${source.line}`;
}

export function SourceQuote({ source }: { source: SourceAnchor }) {
  return (
    <div className="rounded-radius-md bg-surface-elevated p-3">
      <blockquote className="whitespace-pre-wrap break-words text-sm leading-relaxed text-text-secondary">
        {source.quote}
      </blockquote>
      <a
        href={`/notes/${source.noteId}`}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-1 inline-flex min-h-11 items-center text-xs text-accent underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {sourceLocation(source)} · Open source note
      </a>
    </div>
  );
}
