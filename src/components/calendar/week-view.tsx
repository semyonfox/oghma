"use client";

import AssignmentDetailsTrigger from "@/components/assignments/assignment-details-trigger";
import { useEffect, useRef, useState } from "react";
import { XMarkIcon, CheckCircleIcon } from "@heroicons/react/20/solid";
import { CheckCircleIcon as CheckCircleOutline } from "@heroicons/react/24/outline";
import useCalendarStore, { type TimeBlock } from "@/lib/notes/state/calendar";
import useAssignmentStore from "@/lib/notes/state/assignments";
import useI18n from "@/lib/notes/hooks/use-i18n";
import {
  formatDateKey,
  isoToDateKey,
} from "@/lib/notes/utils/calendar-date";
import AssignmentTypeIcon from "@/components/assignments/assignment-type-icon";
import { getAssignmentTypeLabel } from "@/lib/notes/utils/assignment-type";
import {
  WEEK_END_HOUR,
  WEEK_START_HOUR,
  overlapLanes,
  weekGridBlockPosition,
  weekGridSlot,
} from "@/components/calendar/week-view-utils";

import ExamTrigger from "./exam-trigger";
import StudyBlockDialog from "./study-block-dialog";
import useAssignmentDrop, { STUDY_BLOCK_DRAG_TYPE } from "./use-assignment-drop";
import useCalendarItemActions from "./use-calendar-item-actions";

const MIN_HOUR_HEIGHT = 56;
const HOURS = Array.from(
  { length: WEEK_END_HOUR - WEEK_START_HOUR },
  (_, i) => i + WEEK_START_HOUR,
);

function getDays(
  anchor: Date,
  locale: string,
  count: 1 | 7,
): { date: string; label: string; dayNum: string; isToday: boolean }[] {
  const d = new Date(anchor);
  const dow = (d.getDay() + 6) % 7; // monday=0
  if (count === 7) d.setDate(d.getDate() - dow);

  const today = new Date();
  const todayStr = formatDateKey(today);

  return Array.from({ length: count }, (_, i) => {
    const day = new Date(d);
    day.setDate(d.getDate() + i);
    const dateStr = formatDateKey(day);
    return {
      date: dateStr,
      label: day.toLocaleDateString(locale, { weekday: "short" }),
      dayNum: String(day.getDate()),
      isToday: dateStr === todayStr,
    };
  });
}

interface PositionedBlock {
  source: TimeBlock;
  id: string;
  title: string;
  courseColor: string | null;
  completed: boolean;
  top: number;
  height: number;
  col: number;
  lane: number;
  lanes: number;
}

interface WeekViewProps {
  days?: 1 | 7;
  onSelectDate?: (date: string) => void;
  onAddTask?: (date: string, start: string) => void;
}

export default function WeekView({ days = 7, onSelectDate, onAddTask }: WeekViewProps) {
  const { activeLocale, t } = useI18n();
  const assignmentDrop = useAssignmentDrop();
  const {
    currentDate,
    timeBlocks,
    exams,
    setSelectedDate,
  } = useCalendarStore();
  const { assignments } = useAssignmentStore();
  const scrollRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const grabOffset = useRef(0);
  const [blockToMove, setBlockToMove] = useState<TimeBlock | null>(null);
  const [hourHeight, setHourHeight] = useState(MIN_HOUR_HEIGHT);

  const anchor = new Date(currentDate);
  const weekDays = getDays(anchor, activeLocale, days);
  const gridTemplateColumns = `3.5rem repeat(${days}, minmax(0, 1fr))`;
  const [now, setNow] = useState(() => new Date());
  const timeFormatter = new Intl.DateTimeFormat(activeLocale, { hour: "numeric" });
  const dateFormatter = new Intl.DateTimeFormat(activeLocale, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const { toggleBlock, deleteBlock, toggleAssignment } = useCalendarItemActions();

  useEffect(() => {
    const update = () => setNow(new Date());
    const delay = 60_000 - (Date.now() % 60_000);
    let interval: number | undefined;
    const timeout = window.setTimeout(() => {
      update();
      interval = window.setInterval(update, 60_000);
    }, delay);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timeout);
      if (interval) window.clearInterval(interval);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;

    const updateHourHeight = () => {
      const headerHeight = headerRef.current?.offsetHeight ?? 0;
      const availableHeight = Math.max(0, scroll.clientHeight - headerHeight);
      setHourHeight(Math.max(MIN_HOUR_HEIGHT, availableHeight / HOURS.length));
    };

    updateHourHeight();
    const observer = new ResizeObserver(updateHourHeight);
    observer.observe(scroll);
    if (headerRef.current) observer.observe(headerRef.current);
    return () => observer.disconnect();
  }, []);

  // a phone shows about three days at a time, so start on the chosen one
  const chosenDay = (anchor.getDay() + 6) % 7;
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || days === 1 || scroll.scrollWidth <= scroll.clientWidth) return;
    const column = headerRef.current?.children[chosenDay + 1];
    if (column instanceof HTMLElement) scroll.scrollLeft = column.offsetLeft - 56;
  }, [chosenDay, days]);

  const positioned: PositionedBlock[] = [];
  for (const tb of timeBlocks) {
    const start = new Date(tb.starts_at);
    const end = new Date(tb.ends_at);
    const dateStr = formatDateKey(start);
    const colIdx = weekDays.findIndex((d) => d.date === dateStr);
    if (colIdx === -1) continue;

    const { top, height } = weekGridBlockPosition(start, end, hourHeight);

    positioned.push({
      source: tb,
      id: tb.id,
      title: tb.assignment_title || tb.title || t("Study block"),
      courseColor: tb.course_color || null,
      completed: tb.completed ?? false,
      top,
      height,
      col: colIdx,
      lane: 0,
      lanes: 1,
    });
  }
  const positionedByCol = weekDays.map((_, colIdx) => {
    const blocks = positioned.filter((block) => block.col === colIdx);
    const lanes = overlapLanes(blocks);
    return blocks.map((block, index) => ({ ...block, ...lanes[index] }));
  });

  const dueByCol = weekDays.map((day) => ({
    exams: exams.filter((exam) => isoToDateKey(exam.exam_at) === day.date),
    tasks: assignments.filter((task) => task.due_at && isoToDateKey(task.due_at) === day.date),
  }));
  const anyDue = dueByCol.some((due) => due.exams.length > 0 || due.tasks.length > 0);

  const todayCol = weekDays.findIndex((d) => d.isToday);
  const nowTop =
    todayCol >= 0
      ? (now.getHours() + now.getMinutes() / 60 - WEEK_START_HOUR) * hourHeight
      : -1;

  // Clicking a time slot starts the same task flow used elsewhere, prefilled
  // with the chosen deadline.
  const handleGridClick = (
    colIdx: number,
    e: React.MouseEvent<HTMLDivElement>,
  ) => {
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) return;
    const date = weekDays[colIdx].date;
    const startDate = weekGridSlot(date, e.clientY - rect.top, hourHeight);
    setSelectedDate(date);
    const formatTime = (value: Date) =>
      `${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`;
    onAddTask?.(date, formatTime(startDate));
  };

  return (
    <div
      ref={scrollRef}
      className="mobile-dock-clearance h-full overflow-auto overscroll-contain"
      aria-label={days === 1 ? t("Day view") : t("Week view")}
    >
      <div className={`relative min-h-full md:min-w-0 ${days === 7 ? "min-w-[52rem]" : ""}`}>
        <div
          ref={headerRef}
          className="sticky top-0 z-30 grid border-b border-border-subtle bg-surface"
          style={{ gridTemplateColumns }}
        >
          <div className="sticky left-0 z-40 border-r border-border-subtle bg-surface" />
          {weekDays.map((day) => (
            <div
              key={day.date}
              className="flex flex-col items-center bg-surface py-2 text-xs text-text-tertiary"
            >
              <button
                type="button"
                className="flex min-h-11 w-full flex-col items-center justify-center"
                onClick={() => {
                  setSelectedDate(day.date);
                  onSelectDate?.(day.date);
                }}
                aria-label={t("Select {date}", {
                  date: dateFormatter.format(new Date(`${day.date}T12:00:00`)),
                })}
              >
              <span>{day.label}</span>
              <span
                className={`mt-1 flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold ${
                  day.isToday
                    ? "bg-accent text-on-action"
                    : "text-text-secondary"
                }`}
              >
                {day.dayNum}
              </span>
              </button>
            </div>
          ))}
          {anyDue && (
            <div className="sticky left-0 z-40 border-r border-t border-border-subtle bg-surface px-1.5 py-2 text-right text-xs text-text-tertiary">
              {t("Due")}
            </div>
          )}
          {anyDue && dueByCol.map((due, colIdx) => (
            <div key={weekDays[colIdx].date} className="flex min-w-0 flex-col gap-1 border-r border-t border-border-subtle bg-surface p-1">
              {due.exams.map((exam) => <ExamTrigger key={exam.id} exam={exam} className="min-h-6 text-xs" />)}
              {due.tasks.map((task) => {
                const done = task.status === "done";
                const typeLabel = getAssignmentTypeLabel(task.assignment_type);
                return (
                  <div
                    key={task.id}
                    title={t("Due: {title}", { title: `${typeLabel}: ${task.title}` })}
                    className={`flex min-w-0 items-center gap-0.5 rounded-radius-sm border px-0.5 text-xs font-medium ${done ? "border-success-500/30 bg-success-500/10 text-text-tertiary" : "border-border bg-surface text-text-secondary"}`}
                  >
                    <button
                      type="button"
                      onClick={(event) => void toggleAssignment(task.id, done, event.currentTarget)}
                      className="touch-target-24 relative flex h-5 w-5 shrink-0 items-center justify-center rounded-radius-sm transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      aria-label={done ? t("Mark as upcoming") : t("Mark as done")}
                    >
                      {done ? (
                        <CheckCircleIcon className="h-3.5 w-3.5 text-success-500" />
                      ) : (
                        <CheckCircleOutline className="h-3.5 w-3.5 text-text-tertiary" />
                      )}
                    </button>
                    <AssignmentTypeIcon
                      type={task.assignment_type}
                      className="h-3 w-3 shrink-0 text-text-tertiary"
                      label={typeLabel}
                    />
                    <AssignmentDetailsTrigger
                      assignment={task}
                      className={`min-h-6 min-w-0 flex-1 cursor-pointer truncate rounded-radius-sm px-0.5 text-left transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${done ? "line-through opacity-70" : ""}`}
                    />
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        <div
          ref={gridRef}
          className="relative grid"
          style={{ gridTemplateColumns }}
        >
          <div className="sticky left-0 z-20 border-r border-border-subtle bg-surface">
            {HOURS.map((hour) => (
              <div key={hour} style={{ height: hourHeight }} className="relative">
                <span className={`absolute right-2 text-xs tabular-nums text-text-tertiary ${hour === WEEK_START_HOUR ? "top-1" : "-top-2.5"}`}>
                  {timeFormatter.format(new Date(2024, 0, 1, hour))}
                </span>
              </div>
            ))}
          </div>

          {weekDays.map((day, colIdx) => (
            <div
              key={day.date}
              className={`relative cursor-pointer border-r border-border-subtle ${assignmentDrop.dropDate === day.date ? "bg-accent-soft ring-2 ring-inset ring-accent" : ""}`}
              onDragOver={(event) => assignmentDrop.dragOver(event, day.date)}
              onDragLeave={assignmentDrop.dragLeave}
              onDrop={(event) => {
                const rect = gridRef.current?.getBoundingClientRect();
                if (rect) void assignmentDrop.drop(event, weekGridSlot(day.date, event.clientY - rect.top - grabOffset.current, hourHeight));
              }}
              onClick={(event) => handleGridClick(colIdx, event)}
            >
              {HOURS.map((hour) => (
                <div
                  key={hour}
                  style={{ height: hourHeight }}
                  className="border-b border-subtle"
                />
              ))}

              {positionedByCol[colIdx].map((block) => (
                <div
                  key={block.id}
                  className={`group/block absolute rounded-radius-md border px-1.5 py-1 text-xs leading-tight ${block.completed ? "border-success-500/30 bg-success-500/10" : "border-border bg-surface"}`}
                  style={{
                    top: block.top,
                    height: block.height,
                    left: `calc(${(block.lane / block.lanes) * 100}% + 2px)`,
                    width: `calc(${100 / block.lanes}% - 4px)`,
                  }}
                  onClick={(event) => event.stopPropagation()}
                  draggable={!block.completed}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(STUDY_BLOCK_DRAG_TYPE, block.id);
                    event.dataTransfer.effectAllowed = "move";
                    grabOffset.current = event.clientY - event.currentTarget.getBoundingClientRect().top;
                  }}
                  onDragEnd={() => { grabOffset.current = 0; }}
                >
                  <button
                    type="button"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      void deleteBlock(block.id);
                    }}
                    className="touch-target-24 absolute right-0.5 top-0.5 rounded p-0.5 text-text-tertiary opacity-100 transition hover:bg-subtle hover:text-text-secondary md:opacity-0 md:group-hover/block:opacity-100 focus-visible:opacity-100"
                    aria-label={t("Delete study block")}
                    title={t("Delete study block")}
                  >
                    <XMarkIcon className="h-3 w-3" />
                  </button>
                  <div className="flex items-center gap-1">
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${block.completed ? "bg-success-500" : "bg-accent"}`}
                      style={block.courseColor && !block.completed ? { backgroundColor: block.courseColor } : undefined}
                    />
                    <button
                      type="button"
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        void toggleBlock(
                          block.id,
                          block.completed,
                          event.currentTarget,
                        );
                      }}
                      className="touch-target-44 relative shrink-0"
                      aria-label={
                        block.completed
                          ? t("Mark incomplete")
                          : t("Mark complete")
                      }
                    >
                      {block.completed ? (
                        <CheckCircleIcon className="h-3.5 w-3.5 text-success-500" />
                      ) : (
                        <CheckCircleOutline className="h-3.5 w-3.5 text-text-tertiary transition-colors hover:text-accent" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBlockToMove(block.source)}
                      disabled={block.completed}
                      aria-haspopup="dialog"
                      title={block.completed ? block.title : t("Move study block")}
                      className={`mr-4 min-w-0 truncate rounded-radius-sm text-left font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        block.completed
                          ? "text-text-tertiary line-through"
                          : "text-text-secondary hover:underline"
                      }`}
                    >
                      {block.title}
                    </button>
                  </div>
                </div>
              ))}

              {colIdx === todayCol && nowTop >= 0 && (
                <div
                  className="pointer-events-none absolute left-0 right-0 z-10 border-t-2 border-accent"
                  style={{ top: nowTop }}
                >
                  <div className="absolute -left-1 -top-1.5 h-3 w-3 rounded-full bg-accent" />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <StudyBlockDialog
        open={blockToMove !== null}
        onClose={() => setBlockToMove(null)}
        initialDate={formatDateKey(blockToMove ? new Date(blockToMove.starts_at) : now)}
        block={blockToMove ?? undefined}
      />
    </div>
  );
}
