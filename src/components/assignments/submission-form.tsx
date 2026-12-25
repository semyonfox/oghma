"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  ArrowUpTrayIcon,
  DocumentIcon,
  LinkIcon,
  PencilSquareIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";
import {
  maxSubmissionFiles,
  maxSubmissionUrl,
  rejectedSubmission,
  submissionInput,
  submissionReceipt,
  unsentSubmission,
  validateFiles,
  type SubmissionDetails,
  type SubmissionReceipt,
  type SubmissionType,
} from "@/lib/canvas/submission";
import { AssignmentPanel } from "./assignment-record";
import { formatFileSize } from "./coursework-labels";
import SubmissionTextEntry, { useSubmissionDraft } from "./submission-text-entry";
import CanvasProse from "./canvas-prose";
import { submissionHtml } from "@/lib/canvas/submission-text";

const inputClass =
  "block w-full rounded-radius-md border border-border bg-background px-3 py-2.5 text-base leading-relaxed text-text placeholder:text-text-tertiary focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 md:text-sm";
const primary =
  "inline-flex min-h-11 items-center justify-center rounded-radius-md bg-action px-4 text-sm font-medium text-on-action hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50";

const failedUpload = z.object({ code: z.literal("file_upload_failed") });

function FileList({ files, onRemove }: { files: File[]; onRemove?: (index: number) => void }) {
  const { t } = useI18n();
  return (
    <ul className="divide-y divide-border-subtle">
      {files.map((file, index) => (
        <li key={`${file.name}-${index}`} className="flex min-h-11 items-center gap-2 py-1 text-sm">
          <DocumentIcon aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{file.name}</span>
          <span className="shrink-0 text-xs tabular-nums text-text-secondary">
            {formatFileSize(file.size)}
          </span>
          {onRemove && (
            <button
              type="button"
              className="grid size-11 shrink-0 place-items-center rounded-radius-md hover:bg-subtle"
              onClick={() => onRemove(index)}
              aria-label={`${t("Remove")} ${file.name}`}
            >
              <XMarkIcon className="size-4" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function SubmissionForm({
  details,
  now,
  endpoint,
  saving,
  setSaving,
  onReceipt,
  onRecheck,
}: {
  details: SubmissionDetails;
  now: number;
  endpoint: string;
  saving: boolean;
  setSaving: (value: boolean) => void;
  onReceipt: (receipt: SubmissionReceipt) => void;
  onRecheck: () => void;
}) {
  const { t } = useI18n();
  const [type, setType] = useState<SubmissionType>(details.types[0] ?? "online_text_entry");
  const [files, setFiles] = useState<File[]>([]);
  const [picking, setPicking] = useState(false);
  const [review, setReview] = useState(false);
  const [failed, setFailed] = useState<"check" | "changed" | "upload" | "staging" | "limited" | "rejected" | "unsaved" | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const text = useSubmissionDraft(`submission:${details.draftKey}:text`);
  const url = useSubmissionDraft(`submission:${details.draftKey}:url`);
  const draft = type === "online_url" ? url : text;
  const isFile = type === "online_upload";
  const labels = {
    online_text_entry: t("Text entry"),
    online_url: t("Website URL"),
    online_upload: t("Upload files"),
  };
  const icons = { online_text_entry: PencilSquareIcon, online_url: LinkIcon, online_upload: ArrowUpTrayIcon };
  const allowed = details.extensions.map((ext) => `.${ext}`).join(", ");
  const fileError = validateFiles(files, details.extensions, details.maxBytes);
  const fileMessages = {
    empty: "",
    count: t("Choose up to {count} files.", { count: maxSubmissionFiles }),
    size: t("The files exceed the upload limit."),
    invalid: t("Choose a non-empty file with a valid name."),
    duplicate: t("Choose files with different names."),
    extension: t("Choose a file ending in {types}.", { types: allowed }),
  };
  const input = submissionInput.safeParse({ type, content: draft.content });
  const valid = isFile ? !fileError : input.success && draft.state !== "reading";
  const markdown = type === "online_text_entry" && text.formatted;
  const preview = review && markdown ? submissionHtml(text.content, "markdown") : null;
  const emptyPreview = preview !== null && !preview.trim();
  const { due_at, lock_at } = details.assignment;
  const unaccepted = details.pledge !== null && !accepted;
  const late = !!due_at && Date.parse(due_at) < now;
  const closed = !!lock_at && Date.parse(lock_at) <= now;
  const closedMessage = (
    <p role="alert" className="text-sm text-error-700 dark:text-error-300">
      {t("The submission window has closed.")}
    </p>
  );

  useEffect(() => {
    if (review || failed) heading.current?.focus();
  }, [review, failed]);

  async function submit() {
    if (submitting.current || !review || !valid || failed || closed || emptyPreview || unaccepted) return;
    submitting.current = true;
    setSaving(true);
    try {
      const headers = new Headers({ "X-Assignment-Review": details.reviewKey });
      if (details.pledge) headers.set("X-Pledge-Accepted", String(accepted));
      let body: BodyInit;
      if (isFile) {
        const form = new FormData();
        for (const file of files) form.append("files", file);
        body = form;
      } else {
        headers.set("Content-Type", "application/json");
        body = JSON.stringify({ type, content: draft.content, format: markdown ? "markdown" : undefined });
      }
      const response = await fetch(endpoint, { method: "POST", headers, body });
      if (!response.ok) {
        if (response.status === 409) setFailed("changed");
        else if (response.status === 429) setFailed("limited");
        else if (response.status === 422) {
          setReason(rejectedSubmission.parse(await response.json()).reason);
          setFailed("rejected");
        }
        else if (response.status === 503 && unsentSubmission.safeParse(await response.clone().json()).success) setFailed("unsaved");
        else if (isFile && (response.status === 413 || response.status === 400)) setFailed("upload");
        else if (isFile && failedUpload.safeParse(await response.json()).success) setFailed("staging");
        else setFailed("check");
      } else {
        const result = submissionReceipt.parse(await response.json());
        if (!isFile) void draft.clear().catch(() => {});
        onReceipt(result);
      }
    } catch {
      setFailed("check");
    }
    setSaving(false);
    submitting.current = false;
  }

  if (review) {
    return (
      <AssignmentPanel url={details.url}>
        <section className="space-y-4">
          <h3 ref={heading} tabIndex={-1} className="font-medium outline-none">
            {t("Review submission")}
          </h3>
          {type === "online_text_entry" && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-accent"
                disabled={saving || !!failed}
                checked={text.formatted}
                onChange={(event) => text.update(text.content, event.target.checked)}
              />
              {t("Format as Markdown")}
            </label>
          )}
          <div className="rounded-radius-lg border border-border bg-background px-4 py-3">
            <p className="mb-2 text-xs font-medium text-text-secondary">
              {labels[type]} · {t("Attempt {number}", { number: details.attempt + 1 })}
            </p>
            {isFile ? (
              <FileList files={files} />
            ) : emptyPreview ? (
              <p role="alert">{t("The formatted submission is empty.")}</p>
            ) : preview ? (
              <CanvasProse html={preview} />
            ) : (
              <p className="whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">
                {input.success ? input.data.content : draft.content}
              </p>
            )}
          </div>
          {details.attempt > 0 && (
            <p className="text-sm font-medium">
              {t("This will be a new attempt. Check that it includes all your work.")}
            </p>
          )}
          {late && !closed && (
            <p role="status" className="text-sm text-warning-700 dark:text-warning-300">
              {t("The due date has passed. Canvas may mark this late.")}
            </p>
          )}
          {failed ? (
            <div role="alert" className="space-y-2 text-sm text-error-700 dark:text-error-300">
              <p>
                {failed === "changed"
                  ? t("Your assignment or attempt changed. Check Canvas before reviewing again.")
                  : failed === "upload"
                    ? t("Check the files, file types and combined size")
                    : failed === "staging"
                      ? t("File upload failed. No submission was sent. Check Canvas for uploaded files.")
                      : failed === "limited"
                        ? t("Too many uploads. Try again later.")
                        : failed === "rejected"
                          ? t("Canvas did not accept this submission.")
                          : failed === "unsaved"
                            ? t("Your pledge could not be saved, so nothing was sent. Try again.")
                        : t("Submission could not be confirmed. Check Canvas before trying again.")}
              </p>
              {failed === "rejected" && reason && <p className="[overflow-wrap:anywhere]">{reason}</p>}
              {(failed === "changed" || failed === "check") && (
                <button type="button" onClick={onRecheck} className="min-h-11 text-accent underline">
                  {t("Check submission status")}
                </button>
              )}
            </div>
          ) : closed && !saving ? (
            closedMessage
          ) : (
            <p className="text-sm text-text-secondary">
              {t(
                "This sends your work to your lecturer in Canvas. Check the content above before submitting.",
              )}
            </p>
          )}
          {details.pledge && !failed && (!closed || saving) && (
            <fieldset className="rounded-radius-lg border border-border bg-background px-4 py-3">
              <legend className="px-1 text-xs font-medium text-text-secondary">
                {t("Academic integrity pledge")}
              </legend>
              <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-sm leading-relaxed">
                <input
                  type="checkbox"
                  className="mt-1 size-4 shrink-0 accent-accent"
                  autoComplete="off"
                  checked={accepted}
                  disabled={saving}
                  onChange={(event) => setAccepted(event.target.checked)}
                />
                <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{details.pledge}</span>
              </label>
              <p className="text-xs leading-relaxed text-text-secondary">
                {t("OghmaNotes keeps a record of this. Canvas does not get a separate tick.")}
              </p>
            </fieldset>
          )}
          <div className="flex flex-wrap gap-2">
            {!failed && (!closed || saving) && (
              <button
                type="button"
                className={primary}
                disabled={saving || emptyPreview || unaccepted}
                onClick={() => void submit()}
              >
                {saving ? t("Submitting...") : t("Confirm submission")}
              </button>
            )}
            {failed !== "check" && failed !== "changed" && (
              <button
                type="button"
                className="min-h-11 rounded-radius-md px-3 text-sm text-text-secondary hover:bg-subtle"
                disabled={saving}
                onClick={() => {
                  setReview(false);
                  setFailed(null);
                  setAccepted(false);
                }}
              >
                {t("Back to editing")}
              </button>
            )}
          </div>
        </section>
      </AssignmentPanel>
    );
  }

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && !picking && !closed) setReview(true);
      }}
    >
      <AssignmentPanel
        url={details.url}
        action={
          closed ? (
            closedMessage
          ) : (
            <button type="submit" className={primary} disabled={!valid || picking}>
              {t("Review submission")}
            </button>
          )
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-medium text-text">
              {details.attempt ? t("New attempt") : t("Submit to Canvas")}
            </h3>
            <span className="text-sm tabular-nums text-text-secondary">
              {t("Attempt {number}", { number: details.attempt + 1 })}
              {details.allowedAttempts != null && ` / ${details.allowedAttempts}`}
            </span>
          </div>
          {details.types.length > 1 && (
            <div
              role="group"
              aria-label={t("Submission type")}
              className="flex flex-wrap gap-1 rounded-radius-lg bg-subtle p-1"
            >
              {details.types.map((value) => {
                const Icon = icons[value];
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={type === value}
                    onClick={() => {
                      setType(value);
                      setPicking(false);
                    }}
                    className="inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-radius-md px-1 text-sm font-medium text-text-secondary [overflow-wrap:anywhere] hover:text-text aria-pressed:bg-surface-elevated aria-pressed:text-text aria-pressed:shadow-raised sm:px-3"
                  >
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="sm:hidden">
                      {value === "online_upload"
                        ? t("Files")
                        : value === "online_url"
                          ? t("Link")
                          : t("Text")}
                    </span>
                    <span className="hidden sm:inline">{labels[value]}</span>
                  </button>
                );
              })}
            </div>
          )}
          {isFile ? (
            <div>
              <label
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  setFiles([...files, ...event.dataTransfer.files]);
                }}
                className="relative flex cursor-pointer flex-col items-center gap-2 rounded-radius-lg border border-dashed border-border bg-background p-5 text-center hover:bg-subtle focus-within:ring-2 focus-within:ring-accent"
              >
                <ArrowUpTrayIcon className="size-6 text-text-secondary" aria-hidden="true" />
                <span className="text-sm font-medium text-accent">{t("Choose files or drop them here")}</span>
                <span className="text-xs leading-relaxed text-text-secondary">
                  {allowed && `${allowed} · `}
                  {t("Up to {size} in total", { size: formatFileSize(details.maxBytes) })}
                </span>
                <input
                  type="file"
                  multiple
                  accept={allowed || undefined}
                  aria-label={t("Choose files")}
                  className="sr-only"
                  onChange={(event) => {
                    setFiles([...files, ...Array.from(event.currentTarget.files ?? [])]);
                    event.currentTarget.value = "";
                  }}
                />
              </label>
              <FileList files={files} onRemove={(index) => setFiles(files.filter((_, i) => i !== index))} />
              {fileError && fileMessages[fileError] && (
                <p role="alert" className="text-sm text-error-700 dark:text-error-300">
                  {fileMessages[fileError]}
                </p>
              )}
              <p className="mt-2 text-xs leading-relaxed text-text-tertiary">
                {t("Files are uploaded only after confirmation. Choose them again if you close this window.")}
              </p>
            </div>
          ) : (
            <div className="space-y-2 text-sm">
              {type === "online_url" ? (
                <label className="block space-y-2">
                  <span>{t("Website URL")}</span>
                  <input
                    className={inputClass}
                    type="url"
                    required
                    autoComplete="off"
                    placeholder="https://"
                    value={url.content}
                    disabled={url.state === "reading"}
                    maxLength={maxSubmissionUrl}
                    onChange={(event) => url.update(event.target.value)}
                  />
                  {!!url.content && !valid && (
                    <span className="text-sm text-error-700 dark:text-error-300">
                      {t("Enter a full HTTP or HTTPS address.")}
                    </span>
                  )}
                </label>
              ) : (
                <SubmissionTextEntry text={text} picking={picking} setPicking={setPicking} />
              )}
              <p className="text-xs text-text-secondary" role="status">
                {draft.state === "failed"
                  ? t("Draft storage unavailable. Keep a copy before closing.")
                  : draft.state === "saved"
                    ? t("Draft saved on this device")
                    : draft.state === "recovered"
                      ? t("Draft restored")
                      : draft.state === "saving"
                        ? t("Saving...")
                        : null}
              </p>
            </div>
          )}
        </div>
      </AssignmentPanel>
    </form>
  );
}
