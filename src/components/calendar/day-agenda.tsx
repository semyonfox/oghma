"use client";

import { useState } from "react";
import {
  CheckCircleIcon,
  PlayIcon,
  PlusIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { CheckCircleIcon as CheckCircleSolid } from "@heroicons/react/24/solid";
import useAssignmentStore from "@/lib/notes/state/assignments";
import useCalendarStore, { type TimeBlock } from "@/lib/notes/state/calendar";
import usePomodoroStore from "@/lib/notes/state/pomodoro";
import { isoToDateKey, parseLocalDateKey } from "@/lib/notes/utils/calendar-date";
import { getEffectiveAssignmentStatus } from "@/lib/notes/utils/assignment-status";
import useI18n from "@/lib/notes/hooks/use-i18n";
import AssignmentDetailsTrigger from "@/components/assignments/assignment-details-trigger";
import DeadlineMoved from "@/components/assignments/deadline-moved";
import AssignmentTypeIcon from "@/components/assignments/assignment-type-icon";
import ExamTrigger from "./exam-trigger";
import StudyBlockDialog from "./study-block-dialog";
import useCalendarItemActions from "./use-calendar-item-actions";

interface DayAgendaProps {
  dateKey: string;
  onAddTask: () => void;
  onRetry: () => void;
  showHeading?: boolean;
}

export default function DayAgenda({
  dateKey,
  onAddTask,
  onRetry,
  showHeading = true,
}: DayAgendaProps) {
  const { t, activeLocale } = useI18n();
  const {
    assignments,
    loading: assignmentsLoading,
    error: assignmentsError,
  } = useAssignmentStore();
  const {
    timeBlocks,
    loading: blocksLoading,
    error: blocksError,
    reviewDates,
    reviewDatesError,
    examLoad,
    exams,
    examsError,
  } = useCalendarStore();
  const startFocus = usePomodoroStore((state) => state.start);
  const date = parseLocalDateKey(dateKey);
  const heading = date
    ? new Intl.DateTimeFormat(activeLocale, {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(date)
    : dateKey;

  const dayAssignments = assignments
    .filter((assignment) => assignment.due_at && isoToDateKey(assignment.due_at) === dateKey)
    .sort((a, b) => {
      const aTime = a.due_at ? new Date(a.due_at).getTime() : Number.MAX_SAFE_INTEGER;
      const bTime = b.due_at ? new Date(b.due_at).getTime() : Number.MAX_SAFE_INTEGER;
      return aTime - bTime || a.title.localeCompare(b.title);
    });
  const dayBlocks = timeBlocks
    .filter((block) => isoToDateKey(block.starts_at) === dateKey)
    .sort(
      (a, b) =>
        new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime(),
    );
  const dayExams = exams.filter((exam) => isoToDateKey(exam.exam_at) === dateKey);
  const examCards = examLoad[dateKey] ?? 0;
  const empty =
    dayAssignments.length === 0 && dayBlocks.length === 0 && dayExams.length === 0 && examCards === 0;
  const initialLoading =
    (assignmentsLoading || blocksLoading) && empty;
  const error = assignmentsError || blocksError || reviewDatesError || examsError;
  const timeFormatter = new Intl.DateTimeFormat(activeLocale, {
    hour: "numeric",
    minute: "2-digit",
  });

  const { toggleBlock, deleteBlock, toggleAssignment } = useCalendarItemActions();
  const [blockToMove, setBlockToMove] = useState<TimeBlock | null>(null);

  return (
    <section
      className="flex min-h-0 flex-1 flex-col"
      aria-labelledby={showHeading ? "day-agenda-heading" : undefined}
      aria-label={showHeading ? undefined : t("Day agenda")}
    >
      {showHeading && (
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <h2
              id="day-agenda-heading"
              className="wrap-anywhere text-base font-semibold text-text-secondary"
            >
              {heading}
            </h2>
            {reviewDates.has(dateKey) && (
              <p className="mt-0.5 text-xs text-accent">
                ᚑ {t("Quiz reviewed")}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onAddTask}
            className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-radius-md border border-border-subtle px-3 text-xs font-medium text-text-secondary transition-colors hover:bg-subtle"
          >
            <PlusIcon className="h-4 w-4" aria-hidden="true" />
            {t("New Task")}
          </button>
        </div>
      )}

      {initialLoading ? (
        <div role="status" aria-label={t("Loading...")} className="space-y-2 px-4 pb-6">
          {[0, 1].map((row) => (
            <div key={row} aria-hidden="true" className="flex items-start gap-2 rounded-radius-lg border border-border bg-surface p-3">
              <span className="skeleton size-11 rounded-radius-md" />
              <div className="flex flex-1 flex-col gap-2 pt-1">
                <span className="skeleton h-4 w-3/5 rounded-radius-sm" />
                <span className="skeleton h-3 w-2/5 rounded-radius-sm" />
              </div>
            </div>
          ))}
        </div>
      ) : error && empty ? (
        <div role="alert" className="flex flex-col items-center gap-3 px-4 py-10 text-center">
          <p className="text-sm text-error-700 dark:text-error-300">{t("Couldn’t load all calendar events. Try again in a moment.")}</p>
          <button
            type="button"
            onClick={onRetry}
            className="min-h-11 rounded-radius-md border border-border-subtle px-4 text-sm text-text-secondary hover:bg-subtle"
          >
            {t("Try again")}
          </button>
        </div>
      ) : empty ? (
        <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
          <p className="text-sm text-text-tertiary">{t("No plans for this day")}</p>
          <button
            type="button"
            onClick={onAddTask}
            className="min-h-11 rounded-radius-md border border-border-subtle px-4 text-sm font-medium text-text-secondary hover:bg-subtle"
          >
            {t("New Task")}
          </button>
        </div>
      ) : (
        <div className={`obsidian-scrollbar mobile-dock-clearance min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-6 ${showHeading ? "" : "pt-4"}`}>
          {error && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 rounded-radius-md border border-error-500/20 bg-error-500/10 px-3 py-2"
            >
              <span className="text-xs text-error-700 dark:text-error-300">{t("Couldn’t load all calendar events. Try again in a moment.")}</span>
              <button
                type="button"
                onClick={onRetry}
                className="min-h-9 rounded-radius-sm px-2 text-xs font-medium text-text-secondary hover:bg-subtle"
              >
                {t("Try again")}
              </button>
            </div>
          )}

          {examCards > 0 && (
            <p className="rounded-radius-sm bg-accent-soft px-2 py-1.5 text-[13px] text-text-secondary">
              {t("exam.calendar_load", { count: examCards })}
            </p>
          )}

          {dayExams.map((exam) => (
            <div key={exam.id} className="flex items-center gap-2">
              <time dateTime={exam.exam_at} className="shrink-0 font-mono text-xs text-text-tertiary">
                {timeFormatter.format(new Date(exam.exam_at))}
              </time>
              <ExamTrigger exam={exam} className="min-h-11 flex-1 text-sm" />
            </div>
          ))}

          {dayBlocks.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-tertiary">
                {t("Study blocks")}
              </h3>
              <div className="space-y-2">
                {dayBlocks.map((block) => (
                  <article
                    key={block.id}
                    className={`rounded-radius-lg border border-dashed p-3 ${block.completed ? "border-success-500/40 bg-success-500/10" : "border-border-strong bg-surface"}`}
                  >
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={(event) =>
                          void toggleBlock(
                            block.id,
                            block.completed,
                            event.currentTarget,
                          )
                        }
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-radius-md text-text-tertiary hover:bg-subtle hover:text-accent"
                        aria-label={
                          block.completed ? t("Mark incomplete") : t("Mark complete")
                        }
                      >
                        {block.completed ? (
                          <CheckCircleSolid className="h-5 w-5 text-success-500" />
                        ) : (
                          <CheckCircleIcon className="h-5 w-5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setBlockToMove(block)}
                        disabled={block.completed}
                        aria-haspopup="dialog"
                        className="min-h-11 min-w-0 flex-1 rounded-radius-md px-1 pt-1 text-left enabled:hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                      >
                        <span
                          className={`block text-sm font-medium ${
                            block.completed
                              ? "text-text-tertiary line-through"
                              : "text-text-secondary"
                          }`}
                        >
                          {block.assignment_title || block.title || t("Study block")}
                        </span>
                        <span className="mt-1 block text-xs text-text-tertiary">
                          <span className="font-mono">
                            {timeFormatter.format(new Date(block.starts_at))}–
                            {timeFormatter.format(new Date(block.ends_at))}
                          </span>
                          {block.course_name ? ` · ${block.course_name}` : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteBlock(block.id)}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-radius-md text-text-tertiary hover:bg-error-500/10 hover:text-error-600 dark:hover:text-error-400"
                        aria-label={t("Delete study block")}
                      >
                        <TrashIcon className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}

          {dayAssignments.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-tertiary">
                {t("Tasks")}
              </h3>
              <div className="space-y-2">
                {dayAssignments.map((assignment) => {
                  const completed = assignment.status === "done";
                  const effectiveStatus = getEffectiveAssignmentStatus(assignment);
                  return (
                    <article
                      key={assignment.id}
                      className={`rounded-radius-lg border p-3 ${completed ? "border-success-500/30 bg-success-500/10" : "border-border bg-surface"}`}
                    >
                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          onClick={(event) =>
                            void toggleAssignment(
                              assignment.id,
                              completed,
                              event.currentTarget,
                            )
                          }
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-radius-md text-text-tertiary hover:bg-subtle hover:text-accent"
                          aria-label={completed ? t("Mark as upcoming") : t("Mark as done")}
                        >
                          {completed ? (
                            <CheckCircleSolid className="h-5 w-5 text-success-500" />
                          ) : (
                            <CheckCircleIcon className="h-5 w-5" />
                          )}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <AssignmentTypeIcon type={assignment.assignment_type} />
                            <h4
                              className={`min-w-0 text-sm font-medium ${
                                completed
                                  ? "text-text-tertiary line-through"
                                  : "text-text-secondary"
                              }`}
                            >
                              <AssignmentDetailsTrigger
                                assignment={assignment}
                                className="flex min-h-11 w-full items-center rounded-radius-sm px-1 text-left underline decoration-border-subtle underline-offset-4 transition-colors hover:bg-subtle hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                              />
                            </h4>
                          </div>
                          <p className="mt-1 text-xs text-text-tertiary">
                            {assignment.due_at ? (
                              <span className="font-mono">
                                {timeFormatter.format(new Date(assignment.due_at))}
                              </span>
                            ) : (
                              t("No due date")
                            )}
                            {assignment.course_name
                              ? ` · ${assignment.course_name}`
                              : ""}
                            {effectiveStatus === "late" && (
                              <>
                                {" · "}
                                <span className="font-medium text-error-700 dark:text-error-300">
                                  {t("Overdue")}
                                </span>
                              </>
                            )}
                          </p>
                          <DeadlineMoved assignment={assignment} className="mt-1 justify-between" />
                        </div>
                        {!completed && (
                          <button
                            type="button"
                            onClick={() =>
                              startFocus({
                                assignmentId: assignment.id,
                                assignmentTitle: assignment.title,
                                courseName: assignment.course_name ?? undefined,
                                courseColor: assignment.course_color ?? undefined,
                              })
                            }
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-radius-md text-text-tertiary hover:bg-accent-soft hover:text-accent"
                            aria-label={t("Start Focus")}
                          >
                            <PlayIcon className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
      <StudyBlockDialog
        open={blockToMove !== null}
        onClose={() => setBlockToMove(null)}
        initialDate={dateKey}
        block={blockToMove ?? undefined}
      />
    </section>
  );
}
