"use client";

import { useEffect, useState, type ReactNode } from "react";
import { PlayIcon } from "@heroicons/react/24/outline";
import MobileSheet from "@/components/navigation/mobile-sheet";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useAssignmentStore from "@/lib/notes/state/assignments";
import usePomodoroStore, { SESSION_LENGTHS } from "@/lib/notes/state/pomodoro";
import { getEffectiveAssignmentStatus } from "@/lib/notes/utils/assignment-status";
import { CourseDot } from "./focus-parts";

const SHOWN = 8;
const NO_TASK = "";

export default function FocusPicker() {
  const { t, activeLocale } = useI18n();
  const start = usePomodoroStore((state) => state.start);
  const close = usePomodoroStore((state) => state.closePicker);
  const lastLength = usePomodoroStore((state) => state.focusMinutes);
  const [now] = useState(() => Date.now());
  const [minutes, setMinutes] = useState(lastLength);
  const [picked, setPicked] = useState<string | null>(null);
  const { assignments, hasLoaded, fetchAssignments } = useAssignmentStore();
  const dateFormatter = new Intl.DateTimeFormat(activeLocale, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const hours = new Intl.NumberFormat(activeLocale, { maximumFractionDigits: 1 });

  useEffect(() => {
    void fetchAssignments({ quiet: true });
  }, [fetchAssignments]);

  // work that went overdue lately comes first, then the nearest deadlines, then tasks without one
  const tasks = assignments
    .filter((assignment) => {
      if (assignment.due_at ? Date.parse(assignment.due_at) < now - 14 * 86_400_000 : assignment.source === "canvas") return false;
      return getEffectiveAssignmentStatus(assignment) !== "done";
    })
    .sort((a, b) => (a.due_at ? Date.parse(a.due_at) : Infinity) - (b.due_at ? Date.parse(b.due_at) : Infinity) || 0)
    .slice(0, SHOWN);
  const selected = picked ?? tasks[0]?.id ?? NO_TASK;
  const task = tasks.find(({ id }) => id === selected);

  const option = (id: string, content: ReactNode) => (
    <label className="relative flex min-h-14 cursor-pointer items-center gap-3 rounded-radius-lg px-3 py-2 text-text transition-colors hover:bg-subtle has-checked:bg-selected has-checked:ring-[1.5px] has-checked:ring-accent has-focus-visible:ring-2 has-focus-visible:ring-accent">
      <input
        type="radio"
        name="focus-task"
        value={id}
        checked={selected === id}
        onChange={() => setPicked(id)}
        className="absolute inset-0 cursor-pointer opacity-0"
      />
      {content}
    </label>
  );

  return (
    <MobileSheet open onClose={close} title={t("What are you working on?")}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void start({
            minutes,
            assignmentId: task?.id,
            assignmentTitle: task?.title,
            courseName: task?.course_name ?? undefined,
            courseColor: task?.course_color ?? undefined,
          });
        }}
      >
        {!hasLoaded && tasks.length === 0 && (
          <p role="status" className="px-3 py-2 text-sm text-text-tertiary">{t("Loading...")}</p>
        )}
        <ul aria-label={t("Tasks")} className="flex flex-col gap-1 p-0.5 pb-3">
          {tasks.map((item) => {
            const overdue = item.due_at !== null && Date.parse(item.due_at) < now;
            const left = item.estimated_hours === null ? 0 : item.estimated_hours - item.logged_hours;
            return (
              <li key={item.id}>
                {option(item.id, (
                  <>
                    <CourseDot color={item.course_color} />
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-base font-medium">{item.title}</span>
                      {item.course_name && <span className="block truncate text-sm text-text-secondary">{item.course_name}</span>}
                    </span>
                    <span className="shrink-0 text-right text-sm tabular-nums">
                      {item.due_at && (
                        <span className={`block ${overdue ? "font-medium text-error-600 dark:text-error-400" : "text-text-secondary"}`}>
                          {overdue ? t("Overdue") : t("Due {date}", { date: dateFormatter.format(new Date(item.due_at)) })}
                        </span>
                      )}
                      {left > 0 && (
                        <span className="block text-text-tertiary">
                          {t("{time} left", { time: t("{count}h", { count: hours.format(left) }) })}
                        </span>
                      )}
                    </span>
                  </>
                ))}
              </li>
            );
          })}
          <li>
            {option(NO_TASK, (
              <>
                <CourseDot color={null} />
                <span className="text-base text-text-secondary">{t("No task, just the timer")}</span>
              </>
            ))}
          </li>
        </ul>
        <div className="sticky -bottom-3 -mx-3 -mb-3 flex flex-col gap-3 border-t border-border-subtle bg-surface-overlay p-3">
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-text-secondary">{t("Session length")}</legend>
            <div className="grid grid-cols-3 gap-0.5 rounded-radius-lg bg-subtle p-0.5">
              {SESSION_LENGTHS.map((length) => (
                <label
                  key={length}
                  className="relative grid min-h-11 cursor-pointer place-items-center rounded-radius-md text-base font-medium tabular-nums text-text-secondary transition-colors hover:text-text has-checked:bg-selected has-checked:text-text has-checked:shadow-raised has-focus-visible:ring-2 has-focus-visible:ring-accent"
                >
                  <input
                    type="radio"
                    name="focus-length"
                    value={length}
                    checked={minutes === length}
                    onChange={() => setMinutes(length)}
                    className="absolute inset-0 cursor-pointer opacity-0"
                  />
                  {t("{count} min", { count: length })}
                </label>
              ))}
            </div>
          </fieldset>
          <button
            type="submit"
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-radius-lg bg-action text-base font-semibold text-on-action transition-colors hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface-overlay"
          >
            <PlayIcon className="h-5 w-5" aria-hidden="true" />
            {t("Start {count} min", { count: minutes })}
          </button>
        </div>
      </form>
    </MobileSheet>
  );
}
