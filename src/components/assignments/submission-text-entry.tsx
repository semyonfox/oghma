"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { BoldIcon, CodeBracketIcon, ItalicIcon } from "@heroicons/react/24/outline";
import { clearDraft, readDraft, writeDraft, type NoteDraft } from "@/lib/notes/draft-cache";
import { maxSubmissionText } from "@/lib/canvas/submission";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { SubmissionNotePicker } from "./assignment-notes";

const savedAnswer = z.object({ content: z.string(), formatted: z.boolean() });

export function useSubmissionDraft(key: string) {
  const [answer, setAnswer] = useState({ content: "", formatted: false });
  const [state, setState] = useState<"reading" | "ready" | "recovered" | "saving" | "saved" | "failed">(
    "reading",
  );
  const latest = useRef<Promise<NoteDraft | undefined> | null>(null);

  useEffect(() => {
    let active = true;
    void readDraft(key)
      .then((draft) => {
        if (!active) return;
        setAnswer(draft ? savedAnswer.parse(JSON.parse(draft.content)) : { content: "", formatted: false });
        latest.current = Promise.resolve(draft ?? undefined);
        setState(draft ? "recovered" : "ready");
      })
      .catch(() => {
        if (active) setState("failed");
      });
    return () => {
      active = false;
    };
  }, [key]);

  function update(content: string, formatted?: boolean) {
    const value = { content, formatted: formatted ?? answer.formatted };
    setAnswer(value);
    setState("saving");
    const save = writeDraft(key, JSON.stringify(value)).catch(() => undefined);
    latest.current = save;
    void save.then((draft) => {
      if (latest.current === save) setState(draft ? "saved" : "failed");
    });
  }

  async function clear() {
    const saved = await latest.current;
    if (saved) await clearDraft(key, saved);
  }

  return { ...answer, state, update, clear };
}

export default function SubmissionTextEntry({
  text,
  picking,
  setPicking,
}: {
  text: ReturnType<typeof useSubmissionDraft>;
  picking: boolean;
  setPicking: (picking: boolean) => void;
}) {
  const { t } = useI18n();
  const field = useRef<HTMLTextAreaElement>(null);
  const position = useRef<number | null>(null);
  const [tooLong, setTooLong] = useState(false);
  const disabled = text.state === "reading";
  const formats = [
    { label: t("Bold"), mark: "**", icon: BoldIcon },
    { label: t("Italic"), mark: "_", icon: ItalicIcon },
    { label: t("Inline code"), mark: "`", icon: CodeBracketIcon },
  ];

  function focus(start: number, end = start) {
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(start, end);
    });
  }

  function closePicker() {
    setPicking(false);
    field.current?.focus();
  }

  function format(mark: string) {
    const input = field.current;
    if (!input || input.disabled) return;
    const { selectionStart: from, selectionEnd: to, value } = input;
    const left = value.slice(0, from);
    const right = value.slice(to);
    const selected = value.slice(from, to);
    const remove = left.endsWith(mark) && right.startsWith(mark);
    const result = remove
      ? left.slice(0, -mark.length) + selected + right.slice(mark.length)
      : left + mark + selected + mark + right;
    if (result.length > maxSubmissionText) return;
    text.update(result, true);
    const change = remove ? -mark.length : mark.length;
    focus(from + change, to + change);
  }

  function insert(value: string) {
    const at = position.current ?? text.content.length;
    const left = text.content.slice(0, at);
    const right = text.content.slice(at);
    const before = left && !left.endsWith("\n") ? "\n\n" : "";
    const after = right && !right.startsWith("\n") ? "\n\n" : "";
    const combined = left + before + value + after + right;
    setPicking(false);
    setTooLong(combined.length > maxSubmissionText);
    if (combined.length > maxSubmissionText) return;
    text.update(combined);
    focus(at + before.length + value.length);
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="submission-text">{t("Your submission")}</label>
        <button
          type="button"
          className="min-h-11 text-sm font-medium text-accent hover:underline"
          disabled={disabled}
          onClick={picking ? closePicker : () => setPicking(true)}
        >
          {picking ? t("Cancel") : t("Insert note text")}
        </button>
      </div>
      {picking && <SubmissionNotePicker onDismiss={closePicker} insert={insert} />}
      {tooLong && <p role="alert">{t("This note would exceed the text limit.")}</p>}
      <div className="overflow-hidden rounded-radius-md border border-border bg-background focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
        <div
          role="group"
          aria-label={t("Format")}
          className="flex flex-wrap items-center border-b border-border-subtle bg-surface px-1"
        >
          {formats.map(({ label, mark, icon: Icon }) => (
            <button
              key={mark}
              type="button"
              title={label}
              aria-label={label}
              disabled={disabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => format(mark)}
              className="grid size-11 place-items-center rounded-radius-md text-text-secondary hover:bg-subtle hover:text-text lg:size-9"
            >
              <Icon className="size-4" aria-hidden="true" />
            </button>
          ))}
          <label className="ms-auto flex min-h-11 items-center gap-2 px-2 text-xs text-text-secondary lg:min-h-9">
            <input
              type="checkbox"
              className="size-4 accent-accent"
              disabled={disabled}
              checked={text.formatted}
              aria-label={t("Format as Markdown")}
              onChange={(event) => text.update(text.content, event.target.checked)}
            />
            Markdown
          </label>
        </div>
        <textarea
          ref={field}
          id="submission-text"
          dir="auto"
          className="block h-[clamp(7rem,calc(85dvh-30rem),16rem)] w-full resize-y bg-transparent px-3 py-2.5 text-base leading-relaxed focus:outline-none md:text-sm"
          rows={8}
          required
          maxLength={maxSubmissionText}
          value={text.content}
          disabled={disabled}
          onBlur={(event) => {
            position.current = event.currentTarget.selectionEnd;
          }}
          onKeyDown={(event) => {
            if (
              !(event.ctrlKey || event.metaKey) ||
              event.altKey ||
              event.shiftKey ||
              event.nativeEvent.isComposing
            )
              return;
            const key = event.key.toLowerCase();
            if (key !== "b" && key !== "i") return;
            event.preventDefault();
            format(key === "b" ? "**" : "_");
          }}
          onChange={(event) => {
            setTooLong(false);
            text.update(event.target.value);
          }}
        />
      </div>
      <p className="text-xs tabular-nums text-text-tertiary">
        {t("{count} words", { count: text.content.match(/\S+/g)?.length ?? 0 })}
      </p>
    </>
  );
}
