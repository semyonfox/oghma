"use client";

import { useEffect, useState } from "react";
import MobileSheet from "@/components/navigation/mobile-sheet";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useAssignmentStore from "@/lib/notes/state/assignments";
import usePomodoroStore from "@/lib/notes/state/pomodoro";
import { getEffectiveAssignmentStatus } from "@/lib/notes/utils/assignment-status";

const SHOWN = 8;

const rowClass =
  "flex min-h-12 w-full flex-col justify-center rounded-radius-md px-3 py-1.5 text-left text-sm text-text transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50";

export default function FocusPicker() {
  const { t, activeLocale } = useI18n();
  const start = usePomodoroStore((state) => state.start);
  const close = usePomodoroStore((state) => state.closePicker);
  const [oldest] = useState(() => Date.now() - 14 * 86_400_000);
  const { assignments, hasLoaded, fetchAssignments } = useAssignmentStore();
  const dateFormatter = new Intl.DateTimeFormat(activeLocale, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

  useEffect(() => {
    void fetchAssignments({ quiet: true });
  }, [fetchAssignments]);

  // work that went overdue lately comes first, then the nearest deadlines, then tasks without one
  const tasks = assignments
    .filter((assignment) => {
      if (assignment.due_at ? Date.parse(assignment.due_at) < oldest : assignment.source === "canvas") return false;
      return getEffectiveAssignmentStatus(assignment) !== "done";
    })
    .sort((a, b) => (a.due_at ? Date.parse(a.due_at) : Infinity) - (b.due_at ? Date.parse(b.due_at) : Infinity) || 0)
    .slice(0, SHOWN);

  return (
    <MobileSheet open onClose={close} title={t("What are you working on?")}>
      {!hasLoaded && tasks.length === 0 && (
        <p role="status" className="px-3 py-2 text-sm text-text-tertiary">{t("Loading...")}</p>
      )}
      {tasks.length > 0 && (
        <ul>
          {tasks.map((task) => (
            <li key={task.id}>
              <button
                type="button"
                className={rowClass}
                onClick={() => void start({
                  assignmentId: task.id,
                  assignmentTitle: task.title,
                  courseName: task.course_name ?? undefined,
                  courseColor: task.course_color ?? undefined,
                })}
              >
                <span className="w-full truncate font-medium">{task.title}</span>
                <span className="w-full truncate text-xs text-text-tertiary">
                  {[
                    task.course_name,
                    task.due_at && t("Due {date}", { date: dateFormatter.format(new Date(task.due_at)) }),
                  ].filter(Boolean).join(" · ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className={`${rowClass} text-text-secondary`} onClick={() => void start({})}>
        {t("No task, just the timer")}
      </button>
    </MobileSheet>
  );
}
