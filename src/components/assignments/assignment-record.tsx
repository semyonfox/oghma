"use client";

import useI18n from "@/lib/notes/hooks/use-i18n";
import type { AssignmentFeedback } from "@/lib/canvas/assignment-feedback";
import type { PledgeRecord, SubmissionAttempt, SubmissionDetails } from "@/lib/canvas/submission";
import type { StudentAssignment } from "@/lib/canvas-mcp/src/tools/coursework";
import type { ReactNode } from "react";
import { CanvasLink, DownloadLink, type AssignmentFile } from "./assignment-file";
import { RevisionNote } from "./assignment-notes";
import { formatDate, formatFileSize, formatScore } from "./coursework-labels";

export function AssignmentPanel({
  url,
  pending,
  action,
  children,
}: {
  url?: string;
  pending?: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 [scrollbar-gutter:stable] py-4 sm:px-6 sm:py-5">{children}</div>
      {(url || pending) && (
        <div className="flex min-h-[calc(4.25rem+1px)] shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-4 pb-[max(0.75rem,var(--safe-bottom))] pt-3 sm:px-6">
          {url && <CanvasLink url={url} />}
          {action}
        </div>
      )}
    </>
  );
}

export function PledgeAcceptance({ record }: { record: PledgeRecord }) {
  const { t, activeLocale } = useI18n();
  return (
    <div className="space-y-1 rounded-radius-md bg-subtle px-3 py-2 text-sm leading-relaxed">
      <p className="font-medium">
        {t("You accepted the pledge on {date}", { date: formatDate(record.acceptedAt, activeLocale) })}
      </p>
      {record.outcome !== "sent" && (
        <p>
          {record.outcome === "refused"
            ? t("Canvas did not accept this submission.")
            : t("Canvas did not confirm this submission.")}
        </p>
      )}
      <p className="whitespace-pre-wrap text-text-secondary [overflow-wrap:anywhere]">{record.pledge}</p>
      <p className="text-xs text-text-secondary">
        {t("OghmaNotes keeps a record of this. Canvas does not get a separate tick.")}
      </p>
    </div>
  );
}

export function AttemptRecord({
  record,
  possible,
  pledge,
  query,
  onFile,
}: {
  record: SubmissionAttempt;
  possible?: number | null;
  query: string;
  onFile: (file: AssignmentFile) => void;
  pledge?: PledgeRecord | null;
}) {
  const { t, activeLocale } = useI18n();
  const types: Record<string, string> = {
    online_text_entry: t("Text entry"),
    online_url: t("Website URL"),
    online_upload: t("Upload files"),
  };
  return (
    <article className="space-y-2 rounded-radius-lg border border-border bg-background p-4 text-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="font-medium">{t("Attempt {number}", { number: record.attempt })}</h3>
        <time dateTime={record.submittedAt} className="text-text-secondary">
          {formatDate(record.submittedAt, activeLocale)}
        </time>
      </div>
      <p className="flex flex-wrap items-center gap-2 text-text-secondary">
        {record.type && types[record.type] ? types[record.type] : t("Submitted")}
        {record.late && <span className="font-medium text-error-700 dark:text-error-300">{t("Late")}</span>}
        {(record.score != null || record.grade) && (
          <span className="font-medium tabular-nums text-text">
            {formatScore(record.score, possible, record.grade)}
          </span>
        )}
      </p>
      {record.files.map(({ id, name, size }, index) => {
        const file = id ? { id, name, attempt: record.attempt } : null;
        return (
          <div key={index} className="flex min-h-11 items-center gap-2">
            {file ? (
              <button
                type="button"
                onClick={() => onFile(file)}
                className="min-h-11 min-w-0 flex-1 text-start text-accent underline underline-offset-4 [overflow-wrap:anywhere]"
              >
                {name}
              </button>
            ) : (
              <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">{name}</p>
            )}
            {size != null && <span className="shrink-0 text-text-tertiary">{formatFileSize(size)}</span>}
            {file && <DownloadLink query={query} file={file} />}
          </div>
        );
      })}
      {record.url && <p className="[overflow-wrap:anywhere]">{record.url}</p>}
      {record.text && (
        <details>
          <summary className="cursor-pointer py-2 font-medium text-accent">{t("Your submission")}</summary>
          <p className="whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">{record.text}</p>
        </details>
      )}
      {pledge && <PledgeAcceptance record={pledge} />}
    </article>
  );
}

export function FeedbackRecord({
  item,
  details,
  feedback,
}: {
  item: StudentAssignment;
  details: SubmissionDetails | null;
  feedback: AssignmentFeedback | null;
}) {
  const { t, activeLocale } = useI18n();
  const submission = item.submission;
  const marked = submission?.score != null || submission?.grade;
  const unreleased = !marked && submission?.unreleased;
  return (
    <section className="space-y-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xl font-medium tabular-nums">
            {marked
              ? formatScore(submission.score, item.points_possible, submission.grade)
              : unreleased
                ? t("Marked, not released yet")
                : t("No grade yet")}
          </p>
          {submission?.graded_at && (
            <p className="mt-1 text-xs text-text-secondary">
              {t("Graded")} · {formatDate(submission.graded_at, activeLocale)}
            </p>
          )}
          {marked && submission.grade_matches_current_submission === false && (
            <p className="mt-1 text-sm text-text-secondary">{t("This grade is for an earlier attempt.")}</p>
          )}
        </div>
        {details && <RevisionNote details={details} feedback={feedback} />}
      </div>
      {feedback?.comments.length ? (
        feedback.comments.map((comment, index) => (
          <div key={index} className="border-t border-border-subtle pt-4">
            <p className="text-xs font-medium text-text-secondary">
              {comment.author_name}
              {comment.created_at && ` · ${formatDate(comment.created_at, activeLocale)}`}
            </p>
            <p className="mt-1 whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">
              {comment.comment}
            </p>
          </div>
        ))
      ) : (
        <p className="text-text-secondary">
          {unreleased
            ? t("Your lecturer has marked this but has not released it yet. Your mark and feedback will show here when they do.")
            : feedback
              ? t("No written feedback")
              : t("Canvas did not send any feedback. Open the assignment in Canvas to check.")}
        </p>
      )}
      {!!feedback?.rubric?.length && (
        <div>
          <h3 className="mb-2 font-medium">{t("Rubric")}</h3>
          {feedback.rubric.map((criterion) => (
            <div key={criterion.id} className="border-t border-border-subtle py-3">
              <p className="flex justify-between gap-2 font-medium [overflow-wrap:anywhere]">
                {criterion.description}
                {criterion.points != null && (
                  <span className="shrink-0 tabular-nums">
                    {formatScore(criterion.points, criterion.possible)}
                  </span>
                )}
              </p>
              {criterion.comment && (
                <p className="mt-1 whitespace-pre-wrap leading-relaxed text-text-secondary [overflow-wrap:anywhere]">
                  {criterion.comment}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
