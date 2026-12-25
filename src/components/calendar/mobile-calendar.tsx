"use client";

import useAssignmentStore from "@/lib/notes/state/assignments";
import useCalendarStore from "@/lib/notes/state/calendar";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { buildMonthCells } from "@/components/calendar/month-view-utils";
import {
  formatDateKey,
  isoToDateKey,
  parseLocalDateKey,
} from "@/lib/notes/utils/calendar-date";
import DayAgenda from "@/components/calendar/day-agenda";
import DayStrip from "@/components/calendar/day-strip";
import WeekView from "@/components/calendar/week-view";
import AgendaList from "@/components/calendar/agenda-list";
import { ChevronLeftIcon, ChevronRightIcon } from "@heroicons/react/20/solid";
import { dateLocale } from "@/lib/i18n/date-locale";

interface MobileCalendarProps {
  onAddTask: (date: string, time?: string) => void;
  onRetry: () => void;
  onMove: (direction: -1 | 1) => void;
}

const VIEWS = [
  { view: "list", label: "List" },
  { view: "day", label: "Day" },
  { view: "week", label: "Week" },
  { view: "month", label: "Month" },
] as const;

const toolClass =
  "flex h-11 w-9 shrink-0 items-center justify-center rounded-radius-md text-text-secondary transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50";

function dayOfMonth(dateKey: string): string {
  return String(Number(dateKey.split("-")[2]));
}

export default function MobileCalendar({
  onAddTask,
  onRetry,
  onMove,
}: MobileCalendarProps) {
  const { activeLocale, t } = useI18n();
  const {
    currentDate,
    selectedDate,
    setSelectedDate,
    timeBlocks,
    reviewDates,
    examLoad,
    exams,
    phoneView: view,
    setPhoneView,
  } = useCalendarStore();
  const assignments = useAssignmentStore((state) => state.assignments);
  const anchor = new Date(currentDate);
  const today = formatDateKey(new Date());
  const weekdayFormatter = new Intl.DateTimeFormat(dateLocale(activeLocale), { weekday: "narrow" });
  const fullDateFormatter = new Intl.DateTimeFormat(dateLocale(activeLocale), {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  // 1 january 2024 was a monday
  const weekdayLabels = Array.from({ length: 7 }, (_, index) =>
    weekdayFormatter.format(new Date(2024, 0, 1 + index)),
  );
  const monthDays = buildMonthCells({
    anchorDate: anchor,
    assignments,
    timeBlocks,
    selectedDate,
    today: new Date(),
  });

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain">
      <div className="sticky top-0 z-10 shrink-0 border-b border-border-subtle bg-surface px-3 pt-2">
        <div className="-mx-2 flex items-center pb-1">
          <button type="button" onClick={() => onMove(-1)} className={toolClass} aria-label={t("Previous period")}>
            <ChevronLeftIcon className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          </button>
          <div
            role="group"
            aria-label={t("Calendar view")}
            className="flex min-w-0 flex-1 gap-0.5 rounded-[9px] border border-border bg-subtle p-[3px]"
          >
            {VIEWS.map(({ view: option, label }) => (
              <button
                key={option}
                type="button"
                onClick={() => setPhoneView(option)}
                aria-pressed={view === option}
                className={`h-9 min-w-0 flex-1 truncate rounded-[6px] px-1 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${view === option ? "atlas-raised font-semibold text-text" : "text-text-secondary"}`}
              >
                {t(label)}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => onMove(1)} className={toolClass} aria-label={t("Next period")}>
            <ChevronRightIcon className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          </button>
        </div>
        {(view === "list" || view === "day") && (
          <div className="-mx-3 pb-1">
            <DayStrip
              selectedDate={selectedDate}
              today={today}
              onSelect={setSelectedDate}
              weekdayFormatter={weekdayFormatter}
              fullDateFormatter={fullDateFormatter}
              label={t("Select date")}
            />
          </div>
        )}

        {view === "month" && (
          <div id="mobile-calendar-month" className="border-t border-border-subtle pb-2 pt-3">
            <div className="mb-1 grid grid-cols-7 text-center text-[10px] font-medium uppercase text-text-tertiary">
              {weekdayLabels.map((weekday, index) => (
                <span key={`${weekday}-${index}`}>{weekday}</span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-px overflow-hidden rounded-t-radius-md border border-border-subtle bg-border-subtle">
              {monthDays.map((day) => {
                const date = parseLocalDateKey(day.date);
                if (!date) return null;
                const dotCount =
                  day.assignments.length +
                  day.timeBlocks.length +
                  exams.filter((exam) => isoToDateKey(exam.exam_at) === day.date).length +
                  (reviewDates.has(day.date) ? 1 : 0) +
                  (examLoad[day.date] > 0 ? 1 : 0);
                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => setSelectedDate(day.date)}
                    aria-pressed={day.isSelected}
                    aria-label={fullDateFormatter.format(date)}
                    className={`relative flex aspect-square min-h-11 min-w-0 flex-col items-center justify-center text-xs transition-colors focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
                      day.isSelected
                        ? "bg-text text-background"
                        : day.isToday
                          ? "bg-accent font-semibold text-on-action"
                          : "bg-surface text-text-secondary hover:bg-surface-elevated"
                    } ${!day.isCurrentMonth ? "opacity-40" : ""}`}
                  >
                    <time dateTime={day.date}>{dayOfMonth(day.date)}</time>
                    {dotCount > 0 && (
                      <span className="mt-1 flex h-1 items-center gap-0.5" aria-hidden="true">
                        {Array.from({ length: Math.min(dotCount, 3) }, (_, index) => (
                          <span
                            key={index}
                            className={`h-1 w-1 rounded-full ${
                              day.isSelected ? "bg-background" : day.isToday ? "bg-on-action" : "bg-accent"
                            }`}
                          />
                        ))}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {view === "list" && (
        <div className="mobile-dock-clearance">
          <AgendaList onRetry={onRetry} />
        </div>
      )}
      {(view === "day" || view === "week") && (
        <div className="min-h-0 flex-1">
          <WeekView days={view === "day" ? 1 : 7} onSelectDate={() => setPhoneView("day")} onAddTask={onAddTask} />
        </div>
      )}
      {view === "month" && (
        <DayAgenda dateKey={selectedDate} onAddTask={() => onAddTask(selectedDate)} onRetry={onRetry} />
      )}
    </div>
  );
}
