import { workStatus, type StudentAssignment } from "@/lib/canvas-mcp/src/tools/coursework";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { dateLocale } from "@/lib/i18n/date-locale";

export function formatDate(value: string, locale: string) {
  return new Date(value).toLocaleString(dateLocale(locale), {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${Math.ceil(bytes / 1024)} KB`;
  return `${Number((bytes / 1024 ** 2).toFixed(1))} MB`;
}

export function formatScore(
  score: number | null | undefined,
  possible: number | null | undefined,
  grade?: string | null,
) {
  if (score == null) return grade ?? "–";
  return possible == null ? String(score) : `${score} / ${possible}`;
}

export function WorkStatus({
  item,
  now,
  dateShown = false,
}: {
  item: StudentAssignment;
  now: number;
  dateShown?: boolean;
}) {
  const { t } = useI18n();
  const status = workStatus(item, now);
  if (dateShown && status === "undated") return null;
  const attention = status === "missing" || status === "redo" || status === "overdue";
  const complete = status === "graded" || status === "submitted";
  const labels = {
    excused: t("Excused"),
    redo: t("Resubmit"),
    missing: t("Missing"),
    graded: t("Graded"),
    submitted: t("Submitted"),
    closed: t("Closed"),
    locked: t("Locked"),
    no_submission: t("No submission"),
    overdue: t("Overdue"),
    upcoming: t("Upcoming"),
    undated: t("No due date"),
  };
  return (
    <span
      className={`text-xs font-medium ${attention ? "text-error-700 dark:text-error-300" : complete ? "text-success-700 dark:text-success-400" : "text-text-secondary"}`}
    >
      {labels[status]}
      {complete && item.submission?.late && ` · ${t("Late")}`}
    </span>
  );
}
