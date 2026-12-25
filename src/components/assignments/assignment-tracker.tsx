"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  PlayIcon,
  CalendarDaysIcon,
  PlusIcon,
  ArrowPathIcon,
  ChevronRightIcon,
  PencilSquareIcon,
  AdjustmentsHorizontalIcon,
  EllipsisHorizontalIcon,
  MagnifyingGlassIcon,
  TrashIcon,
  CheckIcon,
} from "@heroicons/react/24/outline";
import { CheckCircleIcon as CheckCircleSolid } from "@heroicons/react/24/solid";
import {
  Dialog,
  DialogBackdrop,
  DialogPanel,
  DialogTitle,
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
  Popover,
  PopoverButton,
  PopoverPanel,
  Tab,
  TabGroup,
  TabList,
  TabPanel,
  TabPanels,
} from "@headlessui/react";
import { ChevronUpDownIcon } from "@heroicons/react/20/solid";
import { toast } from "sonner";
import useAssignmentStore, {
  type Assignment,
  type AssignmentTab,
} from "@/lib/notes/state/assignments";
import useCourseStore from "@/lib/notes/state/courses";
import usePomodoroStore from "@/lib/notes/state/pomodoro";
import {
  getAssignmentDueDayDifference,
  getEffectiveAssignmentStatus,
} from "@/lib/notes/utils/assignment-status";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { getCelebrationOrigin, triggerCelebration } from "@/lib/celebration";
import {
  CourseVisibilityDialog,
  mergeCourseVisibilityItems,
  type CourseVisibilityItem,
} from "@/components/course-visibility/course-visibility-manager";
import NewTaskModal from "./new-task-modal";
import RecentGraded from "./recent-graded";
import AssignmentDetailsTrigger from "./assignment-details-trigger";
import AssignmentTypeIcon from "./assignment-type-icon";
import { formatDate } from "./coursework-labels";

import StudyPlanDialog from "@/components/calendar/study-plan-dialog";
import StudyBlockDialog from "@/components/calendar/study-block-dialog";
import { ASSIGNMENT_DRAG_TYPE } from "@/components/calendar/use-assignment-drop";
import { formatDateKey } from "@/lib/notes/utils/calendar-date";

interface AssignmentTrackerProps {
  surface?: "compact" | "full";
  showNewTaskButton?: boolean;
}

interface CourseRingData {
  name: string;
  color: string;
  done: number;
  total: number;
}

function toCourseRings(assignments: Assignment[]): CourseRingData[] {
  const rings = new Map<string, CourseRingData>();
  for (const assignment of assignments) {
    const name = assignment.course_name ?? "Other";
    const ring = rings.get(name) ?? {
      name,
      color: assignment.course_color ?? "var(--color-accent)",
      done: 0,
      total: 0,
    };
    ring.total += 1;
    if (assignment.status === "done") ring.done += 1;
    rings.set(name, ring);
  }
  return Array.from(rings.values()).sort((a, b) => a.name.localeCompare(b.name));
}

const tabs: AssignmentTab[] = ["upcoming", "done", "late"];

function ConcentricRings({ courses }: { courses: CourseRingData[] }) {
  if (courses.length === 0) return null;

  const size = 120;
  const center = size / 2;
  const strokeWidth = 6;
  const gap = 3;
  const outerRadius = center - strokeWidth / 2 - 1;

  return (
    <div className="hidden flex-col items-center gap-2 px-3 py-3 sm:flex">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        {courses.map((course, index) => {
          const radius = outerRadius - index * (strokeWidth + gap);
          if (radius <= 0) return null;
          const circumference = 2 * Math.PI * radius;
          const progress = course.total > 0 ? course.done / course.total : 0;

          return (
            <g key={course.name}>
              <circle
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                strokeWidth={strokeWidth}
                className="stroke-border-subtle"
              />
              {progress > 0 && (
                <circle
                  cx={center}
                  cy={center}
                  r={radius}
                  fill="none"
                  strokeWidth={strokeWidth}
                  stroke={course.color}
                  strokeDasharray={`${circumference * progress} ${circumference * (1 - progress)}`}
                  strokeLinecap="round"
                  transform={`rotate(-90 ${center} ${center})`}
                />
              )}
            </g>
          );
        })}
      </svg>

      <div className="flex max-w-full flex-col gap-1">
        {courses.map((course) => {
          const progress =
            course.total > 0 ? Math.round((course.done / course.total) * 100) : 0;
          return (
            <div
              key={course.name}
              className="flex items-center gap-1.5 text-xs leading-4 text-text-tertiary"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: course.color }}
              />
              <span className="max-w-[120px] truncate">{course.name}</span>
              <span className="ml-auto font-mono tabular-nums opacity-70">{progress}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function urgencyLabel(
  assignment: Assignment,
  now: Date,
  t: (key: string, params?: Record<string, unknown>) => string,
): { text: string; tone: "red" | "amber" | "muted" | "none" } {
  if (!assignment.due_at) return { text: "", tone: "none" };
  const due = new Date(assignment.due_at);
  if (Number.isNaN(due.getTime())) return { text: "", tone: "none" };

  const dayDifference = getAssignmentDueDayDifference(assignment.due_at, now);
  const effectiveStatus = getEffectiveAssignmentStatus(assignment, now);
  if (effectiveStatus === "late") {
    if (dayDifference === 0 || dayDifference === null || dayDifference < -30) {
      return { text: t("Overdue"), tone: "red" };
    }
    return {
      text: t("assignments.overdue", {
        count: Math.max(1, Math.abs(dayDifference ?? -1)),
      }),
      tone: "red",
    };
  }
  if (dayDifference === 0) {
    return { text: t("assignments.due_today"), tone: "red" };
  }
  if (dayDifference === 1) {
    return { text: t("assignments.due_tomorrow"), tone: "amber" };
  }
  if (dayDifference != null && dayDifference > 1) {
    return {
      text: t("assignments.due_in_days", { count: dayDifference }),
      tone: dayDifference <= 3 ? "amber" : "muted",
    };
  }
  return { text: "", tone: "none" };
}

function availabilityText(
  { due_at, unlock_at, lock_at }: Assignment,
  now: Date,
  t: (key: string) => string,
  locale: string,
): string[] {
  const opens = unlock_at && Date.parse(unlock_at) > now.getTime();
  const lines = opens ? [`${t("Available from")} ${formatDate(unlock_at, locale)}`] : [];
  const closesWhenDue = due_at && lock_at && Date.parse(due_at) === Date.parse(lock_at);
  if (lock_at && Date.parse(lock_at) > now.getTime() && (opens || !closesWhenDue)) {
    lines.push(`${t("Available until")} ${formatDate(lock_at, locale)}`);
  }
  return lines;
}

const toneClasses = {
  red: "rounded-full bg-error-500/10 px-1.5 font-medium text-error-700 dark:text-error-300",
  amber: "rounded-full bg-warning-500/15 px-1.5 font-medium text-warning-700 dark:text-warning-400",
  muted: "text-text-tertiary",
  none: "text-text-tertiary",
};

function isVisibleInTab(assignment: Assignment, tab: AssignmentTab, now: Date) {
  const isCanvasUndated = assignment.source === "canvas" && !assignment.due_at;
  const status = getEffectiveAssignmentStatus(assignment, now);
  if (tab === "upcoming") {
    if (isCanvasUndated) return false;
    return status === "upcoming" || status === "in_progress";
  }
  if (tab === "done") return status === "done";
  if (isCanvasUndated) return false;
  return status === "late";
}

interface TaskAction {
  label: string;
  icon: typeof PlayIcon;
  run: () => void;
  danger?: boolean;
}

/** estimated study time that is neither done nor in the calendar yet */
function unplannedMinutes({ estimated_hours, logged_hours, planned_minutes = 0 }: Assignment) {
  return Math.max(0, ((estimated_hours ?? 0) - logged_hours) * 60 - planned_minutes);
}

export default function AssignmentTracker({
  surface = "compact",
  showNewTaskButton = true,
}: AssignmentTrackerProps) {
  const { t, activeLocale } = useI18n();
  const compact = surface === "compact";
  const actionSize = compact
    ? "h-8 w-8 max-lg:h-11 max-lg:w-11"
    : "h-11 w-11";
  const titleHeight = compact ? "min-h-8 max-lg:min-h-11" : "min-h-11";
  const detailsIndent = compact ? "pl-10 max-lg:pl-[3.25rem]" : "pl-[4.5rem]";
  const formatHours = new Intl.NumberFormat(activeLocale, {
    maximumFractionDigits: 2,
  });
  const {
    assignments,
    loading,
    hasLoaded,
    error,
    courseFilter,
    activeTab,
    includeAll,
    includeArchived,
    fetchAssignments,
    syncFromCanvas,
    setCourseFilter,
    setActiveTab,
    setIncludeAll,
    setIncludeArchived,
    updateAssignment,
    deleteAssignment,
    sort,
    setSort,
  } = useAssignmentStore();
  const pomodoroStart = usePomodoroStore((state) => state.start);
  const [showNewTask, setShowNewTask] = useState(false);
  const [taskToSchedule, setTaskToSchedule] = useState<Assignment | null>(null);
  const [taskToEdit, setTaskToEdit] = useState<Assignment | null>(null);
  const [taskToDelete, setTaskToDelete] = useState<Assignment | null>(null);
  const [showPlanner, setShowPlanner] = useState(false);
  const [search, setSearch] = useState("");
  const [showCourseManager, setShowCourseManager] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const previousIncludeArchived = useRef(includeArchived);
  const {
    settings,
    fetchSettings: fetchCourseSettings,
    archiveCourse,
    unarchiveCourse,
  } = useCourseStore();

  useEffect(() => {
    const includeArchivedChanged = previousIncludeArchived.current !== includeArchived;
    previousIncludeArchived.current = includeArchived;
    if (includeArchivedChanged) return;
    void fetchAssignments({ all: includeAll, includeArchived });
  }, [fetchAssignments, includeAll, includeArchived]);

  useEffect(() => {
    void fetchCourseSettings().catch(() => {});
  }, [fetchCourseSettings]);

  useEffect(() => {
    const refresh = () => void fetchAssignments({ quiet: true });
    window.addEventListener("oghma:time-block-changed", refresh);
    return () => window.removeEventListener("oghma:time-block-changed", refresh);
  }, [fetchAssignments]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const courses = Array.from(
    new Set(
      assignments.flatMap((assignment) =>
        assignment.course_name ? [assignment.course_name] : [],
      ),
    ),
  ).sort((a, b) => a.localeCompare(b));
  // a saved pick can drop out of the list (archived or finished since), so only live picks filter
  const selectedCourses = courseFilter.filter((course) => courses.includes(course));
  const matchesCourse = (assignment: { course_name?: string | null }) =>
    selectedCourses.length === 0 ||
    (assignment.course_name != null && selectedCourses.includes(assignment.course_name));
  const courseFilterLabel =
    selectedCourses.length === 0
      ? t("All Courses")
      : selectedCourses.length === 1
        ? selectedCourses[0]
        : t("{count} courses", { count: selectedCourses.length });

  const base = assignments.filter(matchesCourse);
  const courseRings = toCourseRings(base);
  const counts = {
    upcoming: base.filter((assignment) => isVisibleInTab(assignment, "upcoming", now))
      .length,
    done: base.filter((assignment) => isVisibleInTab(assignment, "done", now)).length,
    late: base.filter((assignment) => isVisibleInTab(assignment, "late", now)).length,
  };

  const hoursToPlan = Math.round(base.reduce((total, assignment) =>
    isVisibleInTab(assignment, "upcoming", now) ? total + unplannedMinutes(assignment) : total, 0) / 30) / 2;

  const tabLabels: Record<AssignmentTab, string> = {
    upcoming: t("Upcoming"),
    done: t("Done"),
    late: t("Overdue"),
  };

  const courseVisibilityItems = mergeCourseVisibilityItems(
    Array.from(
      assignments.reduce((map, assignment) => {
        if (!assignment.canvas_course_id || !assignment.course_name) return map;
        const current = map.get(assignment.canvas_course_id) ?? {
          courseId: assignment.canvas_course_id,
          courseName: assignment.course_name,
          count: 0,
        };
        map.set(assignment.canvas_course_id, {
          ...current,
          count: current.count + 1,
        });
        return map;
      }, new Map<string, { courseId: string; courseName: string; count: number }>()),
    ).map(([, item]) => ({
      courseId: item.courseId,
      courseName: item.courseName,
      contextText: `${item.count} ${t("Tasks")}`,
    })),
    settings,
  );

  const retry = () =>
    fetchAssignments({ all: includeAll, includeArchived });

  const handleSync = async () => {
    setSyncing(true);
    const run = async () => {
      const result = await syncFromCanvas();
      if (result?.synced) toast.success(t("Synced"));
      else if (result?.code === "partial") {
        toast.warning(t("Some Canvas tasks could not be updated. Try syncing again."));
      } else if (result?.code === "reconnect") {
        toast.error(t("Your Canvas token is invalid or expired. Please reconnect."));
      } else if (result?.code === "not_connected") {
        toast.error(t("Connect your Canvas LMS account to import your courses and lecture materials."));
      } else toast.error(t("Couldn’t sync tasks from Canvas. Try again."));
    };
    await run()
      .finally(() => {
        setSyncing(false);
      });
  };

  const handleToggleDone = async (assignment: Assignment, control: HTMLElement) => {
    if (updatingTaskId === assignment.id) return;
    const status = assignment.status === "done" ? "upcoming" : "done";
    const origin = status === "done" ? getCelebrationOrigin(control) : undefined;
    setUpdatingTaskId(assignment.id);
    const run = async () => {
      const updated = await updateAssignment(assignment.id, { status });
      if (!updated) {
        toast.error(status === "done"
          ? t("Couldn’t mark the task done. Try again.")
          : t("Couldn’t mark the task as upcoming. Try again."));
        return;
      }
      if (status === "done") {
        void triggerCelebration("assignment", origin);
        toast.success(t("Task marked done"), {
          action: {
            label: t("Undo"),
            onClick: () => {
              void updateAssignment(assignment.id, { status: assignment.status }).then(
                (restored) => {
                  if (!restored) toast.error(t("Couldn’t undo marking the task done. Try again."));
                },
              );
            },
          },
        });
      }
    };
    await run()
      .finally(() => {
        setUpdatingTaskId(null);
      });
  };

  const refreshAssignmentsAndSettings = async () => {
    await Promise.all([fetchCourseSettings(), retry()]);
  };

  const handleSetCourseVisibility = async (
    item: CourseVisibilityItem,
    nextActive: boolean,
  ) => {
    if (nextActive) {
      await unarchiveCourse(item.courseId);
    } else {
      await archiveCourse(item.courseId, item.courseName);
    }
    await refreshAssignmentsAndSettings();
  };

  const handleRestoreArchivedCourses = async (items: CourseVisibilityItem[]) => {
    await Promise.all(items.map((item) => unarchiveCourse(item.courseId)));
    await refreshAssignmentsAndSettings();
  };

  const taskActions = (assignment: Assignment): TaskAction[] => {
    const own = assignment.source === "manual";
    return [
      ...(own ? [{ label: t("Edit task"), icon: PencilSquareIcon, run: () => setTaskToEdit(assignment) }] : []),
      { label: t("Add study block"), icon: CalendarDaysIcon, run: () => setTaskToSchedule(assignment) },
      ...(assignment.status === "done" ? [] : [{
        label: t("Start Focus"),
        icon: PlayIcon,
        run: () => void pomodoroStart({
          assignmentId: assignment.id,
          assignmentTitle: assignment.title,
          courseName: assignment.course_name ?? undefined,
          courseColor: assignment.course_color ?? undefined,
        }),
      }]),
      ...(own ? [{ label: t("Delete"), icon: TrashIcon, run: () => setTaskToDelete(assignment), danger: true }] : []),
    ];
  };

  const handleDelete = async (assignment: Assignment) => {
    setTaskToDelete(null);
    if (await deleteAssignment(assignment.id)) toast.success(t("Task deleted"));
    else toast.error(t("Couldn’t delete the task. Try again."));
  };

  const renderAssignments = (tab: AssignmentTab) => {
    const query = search.trim().toLocaleLowerCase(activeLocale);
    const filtered = base.filter((assignment) =>
      isVisibleInTab(assignment, tab, now) &&
      `${assignment.title} ${assignment.course_name ?? ""}`.toLocaleLowerCase(activeLocale).includes(query),
    );
    // the server already sorts by due date and this sort is stable
    if (sort === "course") {
      filtered.sort((a, b) => (a.course_name ?? "\uffff").localeCompare(b.course_name ?? "\uffff"));
    }

    if (!hasLoaded && loading) {
      return (
        <div role="status" aria-label={t("Loading...")} className="space-y-2 px-3 py-2">
          {[0, 1, 2].map((row) => (
            <div key={row} aria-hidden="true" className="glass-card flex items-start gap-2 rounded-radius-lg px-2 py-1.5">
              <span className="skeleton size-8 shrink-0 rounded-radius-md max-lg:size-11" />
              <div className="flex min-h-8 flex-1 flex-col justify-center gap-1.5">
                <span className="skeleton h-3 w-4/5 rounded-radius-sm" />
                <span className="skeleton h-2 w-1/2 rounded-radius-sm" />
              </div>
            </div>
          ))}
        </div>
      );
    }

    if (error && assignments.length === 0) {
      return (
        <div role="alert" className="flex flex-col items-center gap-3 px-3 py-8 text-center">
          <p className="text-xs text-error-700 dark:text-error-300">{t("Couldn’t load your tasks. Try again in a moment.")}</p>
          <button
            type="button"
            onClick={() => void retry()}
            className="min-h-11 rounded-radius-md border border-border-subtle px-4 text-xs font-medium text-text-secondary hover:bg-subtle"
          >
            {t("Try again")}
          </button>
        </div>
      );
    }

    if (filtered.length === 0) {
      const message = query
        ? t("No tasks match your search")
        : tab === "done"
          ? t("No completed tasks")
          : tab === "late"
            ? t("No overdue tasks")
            : t("No upcoming tasks");
      return (
        <div className="flex flex-col items-center gap-3 px-3 py-8 text-center">
          <p className="text-xs text-text-tertiary opacity-70">{message}</p>
        </div>
      );
    }

    return filtered.map((assignment) => {
      const due = urgencyLabel(assignment, now, t);
      const hoursLogged = Number(assignment.logged_hours) || 0;
      const hoursEstimated = Number(assignment.estimated_hours) || 0;
      const progress =
        hoursEstimated > 0
          ? Math.min(100, Math.max(0, (hoursLogged / hoursEstimated) * 100))
          : 0;
      const completed = assignment.status === "done";
      const availability = completed ? [] : availabilityText(assignment, now, t, activeLocale);

      return (
        <article
          key={assignment.id}
          data-pressable
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData(ASSIGNMENT_DRAG_TYPE, assignment.id);
            event.dataTransfer.effectAllowed = "copy";
          }}
          className={`relative glass-card-interactive cursor-pointer rounded-radius-lg transition-colors ${compact ? "px-2 py-1.5" : "p-3"}`}
        >
          <div className="flex items-start gap-2">
            <button
              type="button"
              onClick={(event) => void handleToggleDone(assignment, event.currentTarget)}
              disabled={updatingTaskId === assignment.id}
              className={`relative z-20 flex ${completed ? "h-8 min-w-16 max-lg:h-11" : actionSize} shrink-0 items-center justify-center gap-1 rounded-radius-md px-1 text-text-tertiary transition-colors hover:bg-subtle hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-50`}
              aria-label={completed ? t("Undo") : assignment.source === "canvas" ? t("Mark done in OghmaNotes only") : t("Mark as done")}
              title={assignment.source === "canvas" ? t("This only changes your task list. Open the assignment to submit.") : undefined}
              aria-pressed={completed}
            >
              {completed ? (
                <CheckCircleSolid className="h-4 w-4 text-success-500" />
              ) : (
                <span aria-hidden="true" className="size-4 rounded-full border-[1.5px] border-current" />
              )}
              {completed && <span className="text-xs font-medium">{t("Undo")}</span>}
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-start gap-1.5">
                {!compact && (
                  <span className={`flex ${titleHeight} shrink-0 items-center`}>
                    <AssignmentTypeIcon type={assignment.assignment_type} />
                  </span>
                )}
                <h3
                  className={`min-w-0 flex-1 text-sm font-medium leading-snug ${completed ? "text-text-tertiary line-through" : "text-text-secondary"}`}
                >
                  <AssignmentDetailsTrigger
                    assignment={assignment}
                    className={`flex ${titleHeight} w-full min-w-0 items-center text-left transition-colors after:absolute after:inset-0 after:z-10 after:content-[''] hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
                  >
                    <span className="flex w-full min-w-0 items-center justify-between gap-1.5">
                      <span className="min-w-0 break-words line-clamp-2">{assignment.title}</span>
                      <ChevronRightIcon className="h-3.5 w-3.5 shrink-0 text-text-tertiary/70" aria-hidden="true" />
                    </span>
                  </AssignmentDetailsTrigger>
                </h3>
              </div>
            </div>
          </div>

          <div className={`${compact ? "" : "mt-1"} flex min-w-0 items-center gap-2 ${detailsIndent}`}>
            {/* actions share the meta line so the title keeps the full card width */}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs leading-4">
              {assignment.course_name && (
                <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-text-tertiary">
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${completed ? "bg-success-500" : "bg-accent"}`}
                  />
                  <span className="truncate">{assignment.course_name}</span>
                </span>
              )}
              {due.text && <span className={toneClasses[due.tone]}>{due.text}</span>}
              {unplannedMinutes(assignment) > 0 && !assignment.planned_minutes && isVisibleInTab(assignment, "upcoming", now) && (
                <span className="text-text-secondary">{t("No time planned")}</span>
              )}
              {availability.map((line) => <span key={line} className="text-text-tertiary">{line}</span>)}
              {completed && (
                <span className="font-medium text-success-700 dark:text-success-400">
                  {assignment.source !== "canvas" ? t("Done") : assignment.submitted_at ? t("Submitted") : assignment.graded_at ? t("Graded") : t("Done locally")}
                </span>
              )}
              {assignment.points_possible != null && (
                <span className="font-mono text-text-tertiary">
                  {assignment.score != null ? `${assignment.score}/` : ""}
                  {assignment.points_possible} {t("assignments.pts")}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center">
              <Menu>
                <MenuButton
                  className={`relative z-20 flex ${actionSize} shrink-0 items-center justify-center rounded-radius-md text-text-tertiary transition-colors hover:bg-subtle hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`}
                  aria-label={t("Actions for {title}", { title: assignment.title })}
                >
                  <EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" />
                </MenuButton>
                <MenuItems
                  anchor="bottom end"
                  className="z-[80] w-52 rounded-radius-lg border border-border-subtle bg-surface-overlay p-1 text-sm text-text shadow-float [--anchor-gap:4px] [--anchor-padding:8px] focus:outline-none"
                >
                  {taskActions(assignment).map(({ label, icon: Icon, run, danger }) => (
                    <MenuItem key={label}>
                      <button
                        type="button"
                        onClick={run}
                        className={`flex min-h-11 w-full items-center gap-2.5 rounded-radius-sm px-2.5 text-left data-[focus]:bg-subtle-hover lg:min-h-9 ${danger ? "text-error-700 dark:text-error-400" : ""}`}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {label}
                      </button>
                    </MenuItem>
                  ))}
                </MenuItems>
              </Menu>
            </div>
          </div>

          {hoursEstimated > 0 && (
            <div className={`${compact ? "mt-1.5" : "mt-2"} flex items-center gap-2 ${detailsIndent}`}>
              <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-subtle" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-accent w-full origin-left transition-[scale] duration-150 ease-out rtl:origin-right"
                  style={{
                    scale: `${progress / 100} 1`,
                  }}
                />
              </div>
              <span className="shrink-0 whitespace-nowrap font-mono text-xs tabular-nums text-text-tertiary">
                {formatHours.format(hoursLogged)} / {formatHours.format(hoursEstimated)}h
              </span>
            </div>
          )}
        </article>
      );
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Link href="/coursework" className="mx-3 mt-2 inline-flex min-h-11 shrink-0 items-center justify-between gap-2 rounded-radius-md px-2 text-sm font-medium text-text-secondary hover:bg-subtle hover:text-text lg:min-h-9">
        {t("Coursework and grades")}
        <ChevronRightIcon className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
      </Link>
      {!compact && showNewTaskButton && (
        <div className="px-3 pt-3">
          <button
            type="button"
            onClick={() => setShowNewTask(true)}
            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-radius-md bg-action px-3 text-sm font-medium text-on-action transition-colors hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <PlusIcon className="h-4 w-4" aria-hidden="true" />
            {t("New Task")}
          </button>
        </div>
      )}
      <label className="relative mx-3 mt-3 block shrink-0">
        <span className="sr-only">{t("Search tasks")}</span>
        <MagnifyingGlassIcon className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-text-tertiary" aria-hidden="true" />
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("Search tasks")}
          className="h-11 w-full rounded-radius-md border border-border-subtle bg-surface ps-8 pe-2.5 text-base text-text placeholder:text-text-tertiary focus:border-accent/50 focus:outline-none focus:ring-1 focus:ring-accent/50 lg:h-8 lg:text-xs"
        />
      </label>
      <div className="flex items-center gap-1.5 px-3 pb-2 pt-2">
        <Listbox
          multiple
          value={selectedCourses}
          // the "All Courses" row carries an empty string, which clears the pick
          onChange={(next: string[]) => setCourseFilter(next.includes("") ? [] : next)}
        >
          <div className="relative z-40 min-w-0 flex-1">
            <ListboxButton className={`relative flex ${compact ? "h-8" : "h-11"} w-full items-center rounded-radius-md py-1.5 pl-3 pr-9 text-left text-xs font-medium glass-card-interactive focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${selectedCourses.length > 0 ? "text-accent" : "text-text-secondary"}`}>
              <span className="min-w-0 truncate">{courseFilterLabel}</span>
              <span className="absolute inset-y-0 right-0 flex items-center pr-2">
                <ChevronUpDownIcon className="h-3.5 w-3.5 text-text-tertiary" />
              </span>
            </ListboxButton>
            <ListboxOptions className="absolute z-[80] mt-1 max-h-72 w-full min-w-56 overflow-auto rounded-radius-md bg-app-page py-1 text-xs shadow-float focus:outline-none">
              <ListboxOption value="" className={`${compact ? "min-h-8 py-1.5" : "min-h-11 py-3"} flex cursor-pointer items-center gap-2 bg-app-page px-3 text-text-secondary hover:bg-subtle data-[focus]:bg-subtle border-b border-border-subtle`}>
                <CheckIcon
                  className={`h-3.5 w-3.5 shrink-0 text-accent ${selectedCourses.length === 0 ? "" : "invisible"}`}
                  aria-hidden="true"
                />
                {t("All Courses")}
              </ListboxOption>
              {courses.map((course) => (
                <ListboxOption key={course} value={course} className={`${compact ? "min-h-8 py-1.5" : "min-h-11 py-3"} flex cursor-pointer items-center gap-2 bg-app-page px-3 text-text-secondary hover:bg-subtle data-[focus]:bg-subtle`}>
                  {({ selected }) => (
                    <>
                      <CheckIcon
                        className={`h-3.5 w-3.5 shrink-0 text-accent ${selected ? "" : "invisible"}`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 truncate">{course}</span>
                    </>
                  )}
                </ListboxOption>
              ))}
            </ListboxOptions>
          </div>
        </Listbox>

        {/* fetch scope, archived courses and course management are occasional, so they share one menu */}
        <Popover className="relative">
          <PopoverButton
            className={`flex ${compact ? "h-8 max-lg:h-11" : "h-11"} w-8 shrink-0 items-center justify-center rounded-radius-md text-text-secondary transition-colors hover:bg-subtle data-[open]:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 max-lg:w-11 ${includeAll || includeArchived ? "text-accent" : ""}`}
            aria-label={t("View")}
            title={t("View")}
          >
            <AdjustmentsHorizontalIcon className="h-4 w-4" aria-hidden="true" />
          </PopoverButton>
          <PopoverPanel
            anchor="bottom end"
            className="z-[80] w-56 rounded-radius-lg border border-border bg-surface-overlay p-1 shadow-float [--anchor-gap:6px] [--anchor-padding:8px] focus:outline-none"
          >
            {({ close }) => (
              <>
                <fieldset className="mb-1 border-b border-border-subtle pb-1">
                  <legend className="px-2.5 pt-1.5 text-xs text-text-tertiary">{t("Sort by")}</legend>
                  {(["due", "course"] as const).map((option) => (
                    <label key={option} className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-radius-sm px-2.5 text-left text-xs text-text-secondary hover:bg-subtle hover:text-text lg:min-h-8">
                      <input
                        type="radio"
                        name="task-sort"
                        checked={sort === option}
                        onChange={() => setSort(option)}
                        className="h-4 w-4 accent-accent"
                      />
                      {option === "due" ? t("Due Date") : t("Course")}
                    </label>
                  ))}
                </fieldset>
                <label className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-radius-sm px-2.5 text-left text-xs text-text-secondary hover:bg-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 lg:min-h-8">
                  <input
                    type="checkbox"
                    checked={includeAll}
                    onChange={(event) => setIncludeAll(event.target.checked)}
                    className="h-4 w-4 rounded border border-border-subtle accent-accent"
                  />
                  {t("Get all")}
                </label>
                <label className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-radius-sm px-2.5 text-left text-xs text-text-secondary hover:bg-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 lg:min-h-8">
                  <input
                    type="checkbox"
                    checked={includeArchived}
                    onChange={(event) => void setIncludeArchived(event.target.checked)}
                    className="h-4 w-4 rounded border border-border-subtle accent-accent"
                  />
                  {t("Show finished and archived courses")}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    close();
                    setShowCourseManager(true);
                  }}
                  className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-radius-sm px-2.5 text-left text-xs text-text-secondary hover:bg-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 lg:min-h-8"
                >
                  {t("Manage")}
                </button>
              </>
            )}
          </PopoverPanel>
        </Popover>
        <button
          type="button"
          onClick={() => void handleSync()}
          disabled={syncing}
          className={`flex ${compact ? "h-8 max-lg:h-11" : "h-11"} w-8 shrink-0 items-center justify-center rounded-radius-md text-text-secondary transition-colors hover:bg-subtle disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 max-lg:w-11`}
          aria-label={t("Sync from Canvas")}
          title={t("Sync from Canvas")}
        >
          <ArrowPathIcon className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} aria-hidden="true" />
        </button>
      </div>

      {surface === "full" && <RecentGraded assignments={base} />}
      {surface === "full" && <ConcentricRings courses={courseRings} />}

      {error && assignments.length > 0 && (
        <div
          role="alert"
          className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-radius-md border border-error-500/20 bg-error-500/10 px-2.5 py-2"
        >
          <span className="text-xs text-error-700 dark:text-error-300">{t("Couldn’t load your tasks. Try again in a moment.")}</span>
          <button
            type="button"
            onClick={() => void retry()}
            className="min-h-9 rounded-radius-sm px-2 text-xs font-medium text-text-secondary hover:bg-subtle"
          >
            {t("Try again")}
          </button>
        </div>
      )}

      {loading && hasLoaded && (
        <p role="status" className="px-3 pb-2 text-xs text-text-tertiary">
          {t("Loading...")}
        </p>
      )}

      <TabGroup
        selectedIndex={tabs.indexOf(activeTab)}
        onChange={(index) => setActiveTab(tabs[index])}
        className="flex min-h-0 flex-1 flex-col"
      >
        <TabList
          className={`mx-3 ${compact ? "mb-2" : "mb-3"} flex flex-wrap gap-1.5`}
          aria-label={t("Tasks")}
        >
          {tabs.map((tab) => (
            <Tab
              key={tab}
              className="h-7 rounded-full border border-border bg-surface px-2.5 text-xs text-text-secondary transition-colors hover:bg-subtle max-lg:min-h-11 data-selected:border-transparent data-selected:bg-text data-selected:font-medium data-selected:text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              {tabLabels[tab]}
              {counts[tab] > 0 && (
                <span className={tab === "late" ? "text-error-700 dark:text-error-300" : undefined}>
                  {" · "}
                  {counts[tab]}
                </span>
              )}
            </Tab>
          ))}
        </TabList>

        {activeTab === "upcoming" && hoursToPlan > 0 && (
          <div className="mx-3 mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-radius-lg bg-accent-soft px-3 py-2 text-xs text-text">
            <p>{t("About {hours} h of study still to plan", { hours: formatHours.format(hoursToPlan) })}</p>
            <button
              type="button"
              onClick={() => setShowPlanner(true)}
              className="min-h-11 font-medium text-accent underline underline-offset-2 lg:min-h-6"
            >
              {t("Plan study time")}
            </button>
          </div>
        )}

        <TabPanels className="min-h-0 flex-1">
          {tabs.map((tab) => (
            <TabPanel
              key={tab}
              className="obsidian-scrollbar h-full space-y-1.5 overflow-y-auto overscroll-contain px-3 focus:outline-none"
            >
              {renderAssignments(tab)}
            </TabPanel>
          ))}
        </TabPanels>
      </TabGroup>

      {compact && showNewTaskButton && (
        <div className="p-3">
          <button
            type="button"
            onClick={() => setShowNewTask(true)}
            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-radius-md bg-action py-2 text-xs font-medium text-on-action transition-colors hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {t("New Task")}
          </button>
        </div>
      )}

      <NewTaskModal
        open={showNewTask}
        onClose={() => setShowNewTask(false)}
        courses={courses}
      />
      <NewTaskModal
        open={taskToEdit !== null}
        onClose={() => setTaskToEdit(null)}
        courses={courses}
        assignment={taskToEdit}
      />
      <StudyBlockDialog
        open={taskToSchedule !== null}
        onClose={() => setTaskToSchedule(null)}
        initialDate={formatDateKey(new Date())}
        assignment={taskToSchedule ?? undefined}
      />
      {showPlanner && (
        <StudyPlanDialog
          onClose={() => setShowPlanner(false)}
          onRefresh={() => window.dispatchEvent(new CustomEvent("oghma:time-block-changed"))}
        />
      )}
      <Dialog open={taskToDelete !== null} onClose={() => setTaskToDelete(null)} role="alertdialog" className="relative z-[90]">
        <DialogBackdrop className="fixed inset-0 bg-black/50" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="w-full max-w-sm rounded-radius-lg border border-border-subtle bg-surface-overlay p-5 shadow-xl">
            <DialogTitle className="text-base font-semibold text-text">{t("Delete this task?")}</DialogTitle>
            <p className="mt-2 break-words text-sm text-text-secondary">
              {t("“{title}” will be gone for good.", { title: taskToDelete?.title ?? "" })}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" autoFocus onClick={() => setTaskToDelete(null)} className="min-h-11 rounded-radius-md px-3 text-sm font-medium text-text-secondary hover:bg-subtle lg:min-h-9">
                {t("Cancel")}
              </button>
              <button
                type="button"
                onClick={() => taskToDelete && void handleDelete(taskToDelete)}
                className="min-h-11 rounded-radius-md bg-error-600 px-3 text-sm font-medium text-white hover:bg-error-700 lg:min-h-9"
              >
                {t("Delete")}
              </button>
            </div>
          </DialogPanel>
        </div>
      </Dialog>
      <CourseVisibilityDialog
        open={showCourseManager}
        onClose={() => setShowCourseManager(false)}
        items={courseVisibilityItems}
        onToggleCourse={handleSetCourseVisibility}
        onRestoreAll={handleRestoreArchivedCourses}
      />
    </div>
  );
}
