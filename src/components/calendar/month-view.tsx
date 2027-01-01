"use client";

import AssignmentDetailsTrigger from "@/components/assignments/assignment-details-trigger";

import { XMarkIcon } from "@heroicons/react/20/solid";
import useCalendarStore from "@/lib/notes/state/calendar";
import useAssignmentStore from "@/lib/notes/state/assignments";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { isoToDateKey } from "@/lib/notes/utils/calendar-date";
import ExamTrigger from "./exam-trigger";
import useAssignmentDrop from "./use-assignment-drop";
import { buildMonthCells, nextFreeStudyHour, weekdayNames } from "@/components/calendar/month-view-utils";
import { DeleteBlockButton, DoneButton } from "./item-buttons";
import { dateLocale } from "@/lib/i18n/date-locale";

function dayOfMonth(dateStr: string): string {
  return String(Number(dateStr.split("-")[2]));
}

interface MonthViewProps {
  onSelectDate?: (date: string) => void;
}

export default function MonthView({ onSelectDate }: MonthViewProps) {
  const { activeLocale, t } = useI18n();
  const assignmentDrop = useAssignmentDrop();
  const {
    currentDate,
    selectedDate,
    setSelectedDate,
    timeBlocks,
    reviewDates,
    examLoad,
    exams,
  } = useCalendarStore();
  const { assignments } = useAssignmentStore();

  const anchor = new Date(currentDate);

  const weekdayFormatter = new Intl.DateTimeFormat(dateLocale(activeLocale), { weekday: "short" });
  const dateFormatter = new Intl.DateTimeFormat(dateLocale(activeLocale), {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const weekdayLabels = weekdayNames(weekdayFormatter);

  const days = buildMonthCells({
    anchorDate: anchor,
    assignments,
    timeBlocks,
    selectedDate,
    today: new Date(),
  });

  return (
    <div
      className="h-full overflow-x-auto overscroll-x-contain"
      aria-label={t("Month view")}
    >
      <div className="flex h-full min-w-[42rem] flex-col md:min-w-0">
      <div className="grid grid-cols-7 gap-px border-b border-border-subtle bg-subtle text-center text-xs font-medium text-text-tertiary">
        {weekdayLabels.map((d) => (
          <div key={d} className="bg-surface py-2">
            {d}
          </div>
        ))}
      </div>

      <div className="flex flex-1 bg-subtle text-xs text-text-tertiary">
        <div className="w-full grid grid-cols-7 grid-rows-6 gap-px">
          {days.map((day) => {
            const items = [
              ...day.assignments.map((task) => ({ ...task, kind: "task" as const, done: task.status === "done" })),
              ...day.timeBlocks.map((block) => ({ ...block, kind: "block" as const, done: block.completed })),
            ];
            const dayExams = exams.filter((exam) => isoToDateKey(exam.exam_at) === day.date);
            return (
            <div
              key={day.date}
              onDragOver={(event) => assignmentDrop.dragOver(event, day.date)}
              onDragLeave={assignmentDrop.dragLeave}
              onDrop={(event) => void assignmentDrop.drop(event, nextFreeStudyHour(day.date, timeBlocks))}
              className={`
                relative group bg-surface px-2 py-1.5 text-left transition-colors hover:bg-surface-elevated
                ${assignmentDrop.dropDate === day.date ? "ring-2 ring-inset ring-accent bg-accent-soft" : ""}
                ${!day.isCurrentMonth ? "opacity-40" : ""}
                ${day.isSelected ? "ring-1 ring-inset ring-accent/50" : ""}
              `}
            >
              <button
                type="button"
                onClick={() => {
                  setSelectedDate(day.date);
                  onSelectDate?.(day.date);
                }}
                className="absolute inset-0 z-0 text-left"
                aria-label={t("Select {date}", {
                  date: dateFormatter.format(new Date(`${day.date}T12:00:00`)),
                })}
              >
                <time
                  dateTime={day.date}
                  className={`
                    absolute left-2 top-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full text-xs
                    ${day.isToday ? "bg-accent font-semibold text-on-action" : ""}
                    ${day.isSelected && !day.isToday ? "bg-subtle font-semibold text-text-secondary" : ""}
                    ${!day.isToday && !day.isSelected ? "text-text-secondary" : ""}
                  `}
                >
                  {dayOfMonth(day.date)}
                </time>
              </button>

              {reviewDates.has(day.date) && (
                <span className="pointer-events-none absolute top-1 right-1.5 z-10 text-xs text-text-tertiary opacity-60 leading-4">
                  ᚑ
                </span>
              )}

              {dayExams.length > 0 && (
                <div className="relative z-10 mt-7 space-y-0.5">
                  {dayExams.map((exam) => <ExamTrigger key={exam.id} exam={exam} className="min-h-7 w-full text-xs" />)}
                </div>
              )}

              {examLoad[day.date] > 0 && (
                <span className={`pointer-events-none relative z-10 ${dayExams.length ? "mt-1" : "mt-7"} block rounded-radius-sm bg-accent-soft px-1.5 py-1 text-xs text-text-secondary`}>
                  {t("exam.calendar_load", { count: examLoad[day.date] })}
                </span>
              )}

              <div className={`pointer-events-none relative z-10 space-y-0.5 ${examLoad[day.date] || dayExams.length ? "mt-1" : "mt-7"}`}>
                {items.slice(0, 2).map(({ kind, id, title, courseColor, done }) => {
                  const assignment = kind === "task" ? assignments.find((item) => item.id === id) : undefined;
                  return (
                    <div
                      key={id}
                      className={`group/item pointer-events-none relative flex min-h-7 items-center gap-1 rounded-radius-sm border py-0.5 pl-1.5 pr-1 text-xs leading-snug ${done ? "border-success-500/30 bg-success-500/10" : "border-border bg-surface"}`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${done ? "bg-success-500" : "bg-accent"}`}
                        style={kind === "block" && courseColor && !done ? { backgroundColor: courseColor } : undefined}
                      />
                      <DoneButton
                        kind={kind}
                        id={id}
                        done={done}
                        className="pointer-events-auto relative h-6 w-6 rounded-radius-sm hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                        iconClassName="h-3 w-3"
                      />
                      {assignment && (
                        <AssignmentDetailsTrigger
                          assignment={assignment}
                          className={`pointer-events-auto min-h-6 min-w-0 flex-1 cursor-pointer truncate rounded-radius-sm px-1 text-left text-text-secondary underline decoration-border-subtle underline-offset-4 transition-colors hover:bg-subtle hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${done ? "line-through opacity-60" : ""}`}
                        />
                      )}
                      {kind === "block" && (
                        <>
                          <span className={`truncate pr-4 ${done ? "text-text-tertiary line-through opacity-60" : "text-text-secondary"}`}>
                            {title || t("Study block")}
                          </span>
                          <DeleteBlockButton
                            id={id}
                            className="touch-target-24 pointer-events-auto absolute right-0.5 top-0.5 rounded p-0.5 opacity-100 transition hover:bg-subtle md:opacity-0 md:group-hover/item:opacity-100 focus-visible:opacity-100"
                          >
                            <XMarkIcon className="h-2.5 w-2.5" />
                          </DeleteBlockButton>
                        </>
                      )}
                    </div>
                  );
                })}
                {items.length > 2 && (
                  <span className="text-xs text-text-tertiary">{t("+{count} more", { count: items.length - 2 })}</span>
                )}
              </div>
            </div>
            );
          })}
        </div>
      </div>
      </div>
    </div>
  );
}
