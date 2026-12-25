"use client";

import { XMarkIcon } from "@heroicons/react/24/outline";
import { toast } from "sonner";
import useAssignmentStore, { type Assignment } from "@/lib/notes/state/assignments";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { isoToDateKey } from "@/lib/notes/utils/calendar-date";
import { dateLocale } from "@/lib/i18n/date-locale";

export default function DeadlineMoved({
  assignment,
  shownDueAt,
  className = "",
}: {
  assignment: Assignment;
  shownDueAt?: string | null;
  className?: string;
}) {
  const { t, activeLocale } = useI18n();
  const { updateAssignment } = useAssignmentStore();
  const { id, due_at, previous_due_at, status } = assignment;
  const dueAt = shownDueAt ?? due_at;
  if (!previous_due_at || !dueAt || !due_at || status === "done") return null;

  const sameDay = isoToDateKey(previous_due_at) === isoToDateKey(dueAt);
  const locale = dateLocale(activeLocale);
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const date = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" });
  const show = (value: string) => (sameDay ? time : date).format(new Date(value)).replace(",", "");
  const from = show(previous_due_at);
  const to = show(dueAt);
  if (from === to) return null;
  const day = sameDay ? `, ${date.format(new Date(dueAt)).replace(",", "")}` : "";
  const earlier = Date.parse(dueAt) < Date.parse(previous_due_at);

  const dismiss = async () => {
    if (!(await updateAssignment(id, { seen_due_at: due_at }))) toast.error(t("Something went wrong"));
  };

  return (
    <div className={`flex items-center gap-1 text-xs leading-4 ${className}`}>
      <p
        className={earlier
          ? "rounded-radius-sm bg-error-500/10 px-1.5 py-0.5 font-medium text-error-700 dark:text-error-300"
          : "text-text-secondary"}
      >
        {t("Moved from {from} to {to}", { from, to: to + day })}
      </p>
      <button
        type="button"
        onClick={() => void dismiss()}
        aria-label={t("Dismiss")}
        title={t("Dismiss")}
        className="relative z-20 grid size-11 shrink-0 place-items-center rounded-radius-md text-text-tertiary hover:bg-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 lg:size-7"
      >
        <XMarkIcon className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
