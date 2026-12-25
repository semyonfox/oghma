"use client";

import { useState } from "react";
import type { Assignment } from "@/lib/notes/state/assignments";
import useI18n from "@/lib/notes/hooks/use-i18n";
import AssignmentDetailsTrigger from "./assignment-details-trigger";
import { dateLocale } from "@/lib/i18n/date-locale";

const SHOWN = 3;

function writtenFeedback({ feedback }: Assignment): string | undefined {
  const text = feedback?.comments.at(-1)?.comment.trim() || feedback?.rubric?.find(({ comment }) => comment.trim())?.comment;
  return text?.replace(/\s+/g, " ").trim().slice(0, 240);
}

// callers pass assignments already narrowed to the selected courses
export default function RecentGraded({ assignments }: { assignments: Assignment[] }) {
  const { t, activeLocale } = useI18n();
  const [cutoff] = useState(() => Date.now() - 60 * 86400000);
  const date = new Intl.DateTimeFormat(dateLocale(activeLocale), { day: "numeric", month: "short" });
  const recent = assignments
    .filter(a => a.graded_at && Date.parse(a.graded_at) >= cutoff)
    .sort((a, b) => Date.parse(b.graded_at!) - Date.parse(a.graded_at!))
    .slice(0, SHOWN);
  if (!recent.length) return null;

  return (
    <section aria-label={t("Recently graded")} className="mx-3 mb-4">
      <h3 className="mb-2 text-sm font-medium text-text">{t("Recently graded")}</h3>
      <div className="flex flex-col gap-2">
        {recent.map(assignment => {
          const feedback = writtenFeedback(assignment);
          return (
            <AssignmentDetailsTrigger key={assignment.id} assignment={assignment} initialSection="feedback"
              className="glass-card-interactive min-h-11 w-full rounded-radius-lg p-3 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50">
              <span className="flex items-baseline justify-between gap-3">
                <span className="line-clamp-2 min-w-0 text-sm font-medium text-text [overflow-wrap:anywhere]">{assignment.title}</span>
                <span className="max-w-[45%] shrink-0 truncate text-sm font-semibold tabular-nums text-text">
                  {assignment.score != null
                    ? `${assignment.score}${assignment.points_possible != null ? ` / ${assignment.points_possible}` : ""}`
                    : assignment.grade ?? t("Graded")}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-xs text-text-tertiary">
                {[assignment.course_name, date.format(new Date(assignment.graded_at!))].filter(Boolean).join(" · ")}
              </span>
              {feedback && (
                <span className="mt-2 line-clamp-2 text-sm text-text-secondary [overflow-wrap:anywhere]">{feedback}</span>
              )}
            </AssignmentDetailsTrigger>
          );
        })}
      </div>
    </section>
  );
}
