"use client";

import { useState } from "react";
import { z } from "zod";
import { DocumentPlusIcon } from "@heroicons/react/24/outline";
import { splitFrontmatter } from "@/lib/notes/frontmatter";
import NoteReferencePicker from "@/components/editor/note-reference-picker";
import type { SubmissionDetails } from "@/lib/canvas/submission";
import type { AssignmentFeedback } from "@/lib/canvas/assignment-feedback";
import useI18n from "@/lib/notes/hooks/use-i18n";

const noteText = z.object({ content: z.string() });

export function SubmissionNotePicker({
  insert,
  onDismiss,
}: {
  insert: (text: string) => void;
  onDismiss: () => void;
}) {
  return (
    <NoteReferencePicker
      textOnly
      onClose={onDismiss}
      onPick={async (note, signal) => {
        const response = await fetch(`/api/notes/${note.id}?fields=content`, { signal });
        if (!response.ok) throw new Error();
        const { content } = noteText.parse(await response.json());
        const body = splitFrontmatter(content).body;
        if (!body.trim()) throw new Error();
        if (!signal.aborted) insert(body);
      }}
    />
  );
}

export function RevisionNote({
  details,
  feedback,
}: {
  details: SubmissionDetails;
  feedback: AssignmentFeedback | null;
}) {
  const { t } = useI18n();
  const [creating, setCreating] = useState(false);
  const [id, setId] = useState("");
  const [failed, setFailed] = useState(false);
  const [includeFeedback, setIncludeFeedback] = useState(false);
  const canCopy =
    details.contentImport &&
    Boolean(feedback?.comments.length || feedback?.rubric?.some((item) => item.comment));

  async function create() {
    setFailed(false);
    setCreating(true);
    const copy = canCopy && includeFeedback ? feedback : null;
    // quote lecturer text literally so it cannot embed links or images in the new note
    const quote = (value: string) => value.replace(/[\\`*_{}[\]()<>!#|~$]/g, "\\$&").replace(/^/gm, "> ");
    const content = [
      `[${t("Open in Canvas")}](${details.url})`,
      ...(copy?.comments ?? []).map((item) => quote(item.comment)),
      ...(copy?.rubric ?? [])
        .filter((item) => item.comment)
        .map((item) => quote(`${item.description}\n${item.comment}`)),
      `## ${t("Revision notes")}\n\n- `,
    ].join("\n\n");
    try {
      const response = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `${details.assignment.name} · ${t("Revision notes")}`.slice(0, 500),
          content,
        }),
      });
      if (response.ok) {
        const note = z.object({ id: z.uuid() }).parse(await response.json());
        setId(note.id);
      } else setFailed(true);
    } catch {
      setFailed(true);
    }
    setCreating(false);
  }

  return (
    <div>
      {!id && canCopy && (
        <label className="flex min-h-11 items-center gap-2 text-sm text-text-secondary">
          <input
            type="checkbox"
            className="size-4 accent-accent"
            disabled={creating}
            checked={includeFeedback}
            onChange={(event) => setIncludeFeedback(event.target.checked)}
          />
          {t("Include feedback in note")}
        </label>
      )}
      {id ? (
        <a
          href={`/notes/${id}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline"
        >
          {t("Open note")}
        </a>
      ) : (
        <button
          type="button"
          onClick={() => void create()}
          disabled={creating}
          className="inline-flex min-h-11 items-center gap-2 rounded-radius-md border border-border px-3 text-sm font-medium hover:bg-subtle disabled:opacity-50"
        >
          <DocumentPlusIcon className="size-4" aria-hidden="true" />
          {creating ? t("Saving...") : t("Create revision note")}
        </button>
      )}
      {failed && (
        <p role="alert" className="text-sm text-error-700 dark:text-error-300">
          {t("Could not create note. Try again.")}
        </p>
      )}
    </div>
  );
}
