"use client";

import { useState } from "react";
import { CheckCircleIcon } from "@heroicons/react/24/outline";
import { CheckCircleIcon as CheckCircleSolid } from "@heroicons/react/24/solid";
import AssignmentDetailsTrigger from "@/components/assignments/assignment-details-trigger";
import DeadlineMoved from "@/components/assignments/deadline-moved";
import useAssignmentStore, { type Assignment } from "@/lib/notes/state/assignments";
import useCalendarStore, { type CalendarExam, type TimeBlock } from "@/lib/notes/state/calendar";
import useI18n from "@/lib/notes/hooks/use-i18n";
import {
  addDaysToDateKey,
  formatDateKey,
  isoToDateKey,
  parseLocalDateKey,
} from "@/lib/notes/utils/calendar-date";
import { LIST_DAYS } from "./calendar-fetch-range";
import ExamTrigger from "./exam-trigger";
import StudyBlockDialog from "./study-block-dialog";
import useCalendarItemActions from "./use-calendar-item-actions";

type Item = { at: string } & (
  | { kind: "exam"; exam: CalendarExam }
  | { kind: "task"; task: Assignment }
  | { kind: "block"; block: TimeBlock }
);

const rowTitle =
  "flex min-h-11 w-full min-w-0 items-center rounded-radius-sm px-1 text-left text-[15px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";

/** the next two weeks as one list, days with nothing on them left out */
export default function AgendaList({ onRetry }: { onRetry: () => void }) {
  const { t, activeLocale } = useI18n();
  const { selectedDate, timeBlocks, exams, examLoad, loading, error: blocksError, reviewDatesError, examsError } = useCalendarStore();
  const { assignments, error: tasksError, loading: tasksLoading } = useAssignmentStore();
  const { toggleBlock, toggleAssignment } = useCalendarItemActions();
  const [blockToMove, setBlockToMove] = useState<TimeBlock | null>(null);
  const today = formatDateKey(new Date());
  const time = new Intl.DateTimeFormat(activeLocale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const weekday = new Intl.DateTimeFormat(activeLocale, { weekday: "long" });
  const dayMonth = new Intl.DateTimeFormat(activeLocale, { day: "numeric", month: "long" });

  const byDate = new Map<string, Item[]>();
  const place = (item: Item) => {
    const key = isoToDateKey(item.at);
    byDate.set(key, [...(byDate.get(key) ?? []), item]);
  };
  for (const exam of exams) place({ at: exam.exam_at, kind: "exam", exam });
  for (const task of assignments) if (task.due_at) place({ at: task.due_at, kind: "task", task });
  for (const block of timeBlocks) place({ at: block.starts_at, kind: "block", block });

  const days = Array.from({ length: LIST_DAYS }, (_, index) => addDaysToDateKey(selectedDate, index))
    .flatMap((key) => {
      const items = byDate.get(key) ?? [];
      return items.length > 0 || examLoad[key] > 0 ? [{ key, items: items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) }] : [];
    });
  const failed = blocksError || tasksError || reviewDatesError || examsError;

  const tick = (done: boolean, label: string, onClick: (control: HTMLElement) => void) => (
    <button
      type="button"
      onClick={(event) => onClick(event.currentTarget)}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-radius-md text-text-tertiary hover:bg-subtle hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      aria-label={label}
    >
      {done ? (
        <CheckCircleSolid className="h-5 w-5 text-success-500" aria-hidden="true" />
      ) : (
        <CheckCircleIcon className="h-5 w-5" aria-hidden="true" />
      )}
    </button>
  );

  return (
    <section aria-label={t("List")} className="px-4 pb-6">
      {failed && (
        <div role="alert" className="mt-3 flex items-center justify-between gap-2 rounded-radius-md border border-error-500/20 bg-error-500/10 px-3 py-2">
          <span className="text-xs text-error-700 dark:text-error-300">{t("Couldn’t load all calendar events. Try again in a moment.")}</span>
          <button type="button" onClick={onRetry} className="min-h-11 rounded-radius-sm px-2 text-xs font-medium text-text-secondary hover:bg-subtle">
            {t("Try again")}
          </button>
        </div>
      )}
      {days.length === 0 && !failed && (
        loading || tasksLoading ? (
          <div role="status" aria-label={t("Loading...")} className="space-y-2 pt-5">
            {[0, 1, 2].map((row) => <span key={row} aria-hidden="true" className="skeleton block h-11 rounded-radius-md" />)}
          </div>
        ) : (
          <p className="py-10 text-center text-sm text-text-tertiary">{t("Nothing planned in the next two weeks")}</p>
        )
      )}
      {days.map(({ key, items }) => {
        const date = parseLocalDateKey(key);
        if (!date) return null;
        return (
          <div key={key} className="pt-4">
            <h2 className="flex items-baseline gap-2 pb-1">
              <span className="font-serif text-[17px] font-bold text-text">
                {key === today ? t("Today") : weekday.format(date)}
              </span>
              <time dateTime={key} className="text-[13px] text-text-tertiary">{dayMonth.format(date)}</time>
            </h2>
            {examLoad[key] > 0 && (
              <p className="my-1 rounded-radius-sm bg-accent-soft px-2 py-1.5 text-[13px] text-text-secondary">
                {t("exam.calendar_load", { count: examLoad[key] })}
              </p>
            )}
            <ul className="empty:hidden divide-y divide-border-subtle">
              {items.map((item) => {
                const clock = (
                  <time dateTime={item.at} className="w-11 shrink-0 font-mono text-xs tabular-nums text-text-tertiary">
                    {time.format(new Date(item.at))}
                  </time>
                );
                if (item.kind === "exam") {
                  return (
                    <li key={item.exam.id} className="flex items-center gap-1 py-1">
                      {clock}
                      <ExamTrigger exam={item.exam} className="min-h-11 flex-1 text-[15px]" />
                    </li>
                  );
                }
                if (item.kind === "task") {
                  const { task } = item;
                  const done = task.status === "done";
                  return (
                    <li key={task.id} className="flex items-center gap-1 py-1">
                      {clock}
                      {tick(done, done ? t("Mark as upcoming") : t("Mark as done"), (control) =>
                        void toggleAssignment(task.id, done, control))}
                      <div className="min-w-0 flex-1">
                        <AssignmentDetailsTrigger
                          assignment={task}
                          className={`${rowTitle} ${done ? "text-text-tertiary line-through" : "text-text"}`}
                        />
                        <p className="-mt-2 truncate px-1 pb-1 text-[13px] text-text-tertiary">
                          {t("Due")}{task.course_name ? ` · ${task.course_name}` : ""}
                        </p>
                        <DeadlineMoved assignment={task} className="justify-between px-1" />
                      </div>
                    </li>
                  );
                }
                const { block } = item;
                return (
                  <li key={block.id} className="flex items-center gap-1 py-1">
                    {clock}
                    {tick(block.completed, block.completed ? t("Mark incomplete") : t("Mark complete"), (control) =>
                      void toggleBlock(block.id, block.completed, control))}
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        disabled={block.completed}
                        onClick={() => setBlockToMove(block)}
                        className={`${rowTitle} ${block.completed ? "text-text-tertiary line-through" : "text-text"}`}
                      >
                        <span className="truncate">{block.assignment_title || block.title || t("Study block")}</span>
                      </button>
                      <p className="-mt-2 truncate px-1 pb-1 text-[13px] text-text-tertiary">
                        {t("Study block")}, {time.format(new Date(block.starts_at))}–{time.format(new Date(block.ends_at))}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      <StudyBlockDialog
        open={blockToMove !== null}
        onClose={() => setBlockToMove(null)}
        initialDate={blockToMove ? isoToDateKey(blockToMove.starts_at) : selectedDate}
        block={blockToMove ?? undefined}
      />
    </section>
  );
}
