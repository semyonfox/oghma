"use client";

import { useEffect, useRef, useState, useEffectEvent } from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  PlusIcon,
} from "@heroicons/react/20/solid";
import {
  Group as PanelGroup,
  Panel,
  Separator as PanelResizeHandle,
} from "react-resizable-panels";
import useCalendarStore from "@/lib/notes/state/calendar";
import useLayoutStore from "@/lib/notes/state/layout";
import useMediaQuery from "@/lib/hooks/use-media-query";
import useI18n from "@/lib/notes/hooks/use-i18n";
import PrimaryNavigation from "@/components/navigation/primary-navigation";
import MobileAppHeader from "@/components/navigation/mobile-app-header";
import MobileDrawer from "@/components/navigation/mobile-drawer";
import MobileBottomNavigation from "@/components/navigation/mobile-bottom-navigation";
import PageBar from "@/components/navigation/page-bar";
import MonthView from "@/components/calendar/month-view";
import WeekView from "@/components/calendar/week-view";
import { Alert } from "@/components/alert";
import AssignmentTracker from "@/components/assignments/assignment-tracker";
import MobileCalendar from "@/components/calendar/mobile-calendar";
import CalendarSubscriptionDialog from "@/components/calendar/calendar-subscription-dialog";
import StudyPlanDialog from "@/components/calendar/study-plan-dialog";
import DayAgendaDialog from "@/components/calendar/day-agenda-dialog";
import AddMenu, { PhoneCalendarMenu, type AddKind } from "@/components/calendar/add-menu";
import ExamDialog from "@/components/calendar/exam-dialog";
import StudyBlockDialog from "@/components/calendar/study-block-dialog";
import NewTaskModal from "@/components/assignments/new-task-modal";
import useAssignmentStore from "@/lib/notes/state/assignments";
import {
  addDaysToDateKey,
  addMonthsToDateKey,
  localDateKeyRangeToIso,
  parseLocalDateKey,
} from "@/lib/notes/utils/calendar-date";
import OpenFromLink from "@/components/navigation/open-from-link";
import type { OpenName } from "@/lib/global-search/open-links";
import { getCalendarFetchRange } from "@/components/calendar/calendar-fetch-range";
import { dateLocale } from "@/lib/i18n/date-locale";

export default function CalendarPage() {
  const { activeLocale, t } = useI18n();
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [tasksOpen, setTasksOpen] = useState(false);
  const [dayDetailsOpen, setDayDetailsOpen] = useState(false);
  const [subscribeOpen, setSubscribeOpen] = useState(false);
  const [plannerOpen, setPlannerOpen] = useState(false);
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [newTaskDueAt, setNewTaskDueAt] = useState<string>();
  const [adding, setAdding] = useState<"block" | "exam" | null>(null);
  const {
    view,
    currentDate,
    setView,
    navigateForward,
    navigateBack,
    goToToday,
    selectedDate,
    setSelectedDate,
    fetchTimeBlocks,
    fetchReviewDates,
    fetchExams,
    phoneView,
    setPhoneView,
    examsError,
    error: blocksError,
    reviewDatesError,
  } = useCalendarStore();
  const fetchAssignments = useAssignmentStore(
    (state) => state.fetchAssignments,
  );
  const assignments = useAssignmentStore((state) => state.assignments);
  const assignmentsError = useAssignmentStore((state) => state.error);
  const treeWidth = useLayoutStore((state) => state.treeWidth);
  const rightPanelWidth = useLayoutStore((state) => state.rightPanelWidth);
  const sidePanelWidth = useLayoutStore((state) => state.sidePanelWidth);
  const setActiveNav = useLayoutStore((state) => state.setActiveNav);
  const setSizes = useLayoutStore((state) => state.setSizes);
  const taskPanelWidthRef = useRef(rightPanelWidth);
  const courses = Array.from(
    new Set(
      assignments.flatMap((assignment) =>
        assignment.course_name ? [assignment.course_name] : [],
      ),
    ),
  );

  const openNewTask = (date: string, time = "09:00") => {
    setNewTaskDueAt(`${date}T${time}`);
    setNewTaskOpen(true);
  };

  const add = (kind: AddKind) => {
    if (kind === "task") openNewTask(selectedDate);
    else setAdding(kind);
  };

  const openFromLink = (name: OpenName<"calendar">) => {
    if (name === "task" || name === "block" || name === "exam") add(name);
    else if (name === "plan") setPlannerOpen(true);
    else if (name === "subscribe") setSubscribeOpen(true);
    else {
      setPhoneView(name);
      if (name !== "list") setView(name);
    }
  };

  useEffect(() => {
    setActiveNav("calendar");
  }, [setActiveNav]);

  useEffect(() => {
    void fetchAssignments();
    void fetchExams();
  }, [fetchAssignments, fetchExams]);

  const fetchView = isDesktop === false ? phoneView : view;
  const calendarFetchRange = getCalendarFetchRange(currentDate, fetchView);
  const { startDateKey, endDateKey } = calendarFetchRange;

  const refreshTimeBlocks = () => {
    const range = localDateKeyRangeToIso(startDateKey, endDateKey);
    void fetchTimeBlocks(range.start, range.end);
  };

  const refreshCalendar = () => {
    refreshTimeBlocks();
    void fetchReviewDates(startDateKey, endDateKey);
  };

  const onRangeChange = useEffectEvent(refreshCalendar);
  useEffect(() => {
    if (isDesktop !== null) onRangeChange();
  }, [isDesktop, startDateKey, endDateKey]);

  // chat tools create blocks outside this page
  const onTimeBlockChange = useEffectEvent(refreshTimeBlocks);
  useEffect(() => {
    const handleChange = () => onTimeBlockChange();
    window.addEventListener("oghma:time-block-changed", handleChange);
    return () =>
      window.removeEventListener("oghma:time-block-changed", handleChange);
  }, []);

  const current = new Date(currentDate);
  const monthYear = current.toLocaleDateString(dateLocale(activeLocale), {
    month: "long",
    year: "numeric",
  });
  const mobileMonthYear = current.toLocaleDateString(dateLocale(activeLocale), {
    month: "short",
    year: "numeric",
  });
  const weekStart = parseLocalDateKey(startDateKey) ?? current;
  const weekLabel =
    view === "day"
      ? current.toLocaleDateString(dateLocale(activeLocale), { weekday: "long", day: "numeric", month: "long" })
      : view === "week"
      ? t("Week of {date}", {
          date: weekStart.toLocaleDateString(dateLocale(activeLocale), {
            month: "short",
            day: "numeric",
          }),
        })
      : monthYear;
  const moveMobilePeriod = (direction: -1 | 1) => {
    setSelectedDate(
      phoneView === "month"
        ? addMonthsToDateKey(selectedDate, direction)
        : addDaysToDateKey(selectedDate, phoneView === "day" ? direction : direction * 7),
    );
  };

  return (
    <div className="flex h-app flex-col bg-app-page text-text">
      <OpenFromLink page="calendar" onOpen={openFromLink} />
      <MobileAppHeader
        title={<span aria-label={monthYear}>{mobileMonthYear}</span>}
        actions={
          <>
            <PhoneCalendarMenu
              onToday={goToToday}
              onOpenTasks={() => setTasksOpen(true)}
              onPlanStudy={() => setPlannerOpen(true)}
              onSubscribe={() => setSubscribeOpen(true)}
            />
            <AddMenu onAdd={add} />
          </>
        }
      />

      <div className="flex min-h-0 flex-1">
        {isDesktop === true && (
          <div className="desktop-navigation-rail w-64 shrink-0 border-r border-border">
            <PrimaryNavigation variant="sidebar" />
          </div>
        )}
        <PanelGroup
          key={isDesktop ? "with-tasks" : "without-tasks"}
          orientation="horizontal"
          className="min-w-0 flex-1"
          onLayoutChanged={() => {
            setSizes(treeWidth, taskPanelWidthRef.current, sidePanelWidth);
          }}
        >
          <Panel id="calendar" minSize="480px" className="flex min-w-0">
            <main
              className="flex h-full w-full min-w-0 flex-1 flex-col"
              aria-label={t("Calendar")}
            >
              <PageBar
                title={t("Calendar")}
                detail={<time>{weekLabel}</time>}
                actions={
                  <>
                  <div className="relative flex h-8 items-center overflow-hidden rounded-radius-md glass-card">
                    <button
                      type="button"
                      onClick={navigateBack}
                      className="flex h-8 w-8 items-center justify-center text-text-tertiary transition-colors hover:bg-subtle hover:text-text-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50"
                      aria-label={t("Previous period")}
                    >
                      <ChevronLeftIcon className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={goToToday}
                      className="hidden h-8 px-3 text-xs font-medium text-text-secondary hover:bg-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50 lg:block"
                    >
                      {t("Today")}
                    </button>
                    <button
                      type="button"
                      onClick={navigateForward}
                      className="flex h-8 w-8 items-center justify-center text-text-tertiary transition-colors hover:bg-subtle hover:text-text-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50"
                      aria-label={t("Next period")}
                    >
                      <ChevronRightIcon className="h-4 w-4" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setPlannerOpen(true)}
                    className="flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-radius-md px-2 text-xs font-medium text-text-tertiary transition-colors hover:bg-subtle hover:text-text-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                    aria-label={t("Plan study time")}
                    title={t("Plan study time")}
                  >
                    <ClockIcon className="h-4 w-4" aria-hidden="true" />
                    <span className="hidden max-w-36 truncate @2xl:inline">{t("Plan study time")}</span>
                  </button>

                  <div
                    role="group"
                    aria-label={t("Calendar")}
                    className="flex h-8 items-center gap-0.5 rounded-full border border-border bg-surface-elevated p-0.5"
                  >
                    {(["day", "week", "month"] as const).map((option) => (
                      <button
                        key={option}
                        type="button"
                        onClick={() => setView(option)}
                        aria-pressed={view === option}
                        className={`flex h-7 items-center rounded-full px-3 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
                          view === option
                            ? "atlas-raised text-text"
                            : "text-text-tertiary hover:text-text-secondary"
                        }`}
                      >
                        {option === "day" ? t("Day") : option === "week" ? t("Week") : t("Month")}
                      </button>
                    ))}
                  </div>
                  <AddMenu onAdd={add} />
                  </>
                }
              />

              {isDesktop === true && (blocksError || reviewDatesError || assignmentsError || examsError) && (
                <Alert
                  role="alert"
                  variant="error"
                  className="mx-4 mt-3 mb-2 shrink-0"
                  description={
                    <div className="flex flex-wrap items-center justify-between gap-x-3">
                      <p>{t("Couldn’t load all calendar events. Try again in a moment.")}</p>
                      <button
                        type="button"
                        className="min-h-6 font-medium underline underline-offset-2"
                        onClick={() => {
                          if (assignmentsError) void fetchAssignments();
                          if (blocksError) refreshTimeBlocks();
                          if (examsError) void fetchExams();
                          if (reviewDatesError) void fetchReviewDates(startDateKey, endDateKey);
                        }}
                      >
                        {t("Try again")}
                      </button>
                    </div>
                  }
                />
              )}

              <div className="min-h-0 flex-1 overflow-hidden">
                {isDesktop === null ? (
                  <div role="status" aria-label={t("Loading...")} className="px-4 py-3">
                    <div aria-hidden="true" className="skeleton h-8 w-40 rounded-radius-md" />
                  </div>
                ) : isDesktop === false ? (
                  <MobileCalendar
                    onAddTask={openNewTask}
                    onMove={moveMobilePeriod}
                    onRetry={() => {
                      void fetchAssignments();
                      void fetchExams();
                      refreshCalendar();
                    }}
                  />
                ) : view === "month" ? (
                  <MonthView onSelectDate={() => setDayDetailsOpen(true)} />
                ) : (
                  <WeekView
                    days={view === "day" ? 1 : 7}
                    onSelectDate={() => setDayDetailsOpen(true)}
                    onAddTask={openNewTask}
                  />
                )}
              </div>
              {isDesktop === true && (
                <footer className="flex h-9 shrink-0 items-center justify-between gap-4 border-t border-border-subtle bg-surface px-6 text-xs text-text-tertiary">
                  <span className="truncate">{view !== "month" && t("Drag a study block to move it")}</span>
                  <button
                    type="button"
                    onClick={() => setSubscribeOpen(true)}
                    className="min-h-6 shrink-0 rounded-radius-sm underline underline-offset-4 hover:text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                  >
                    {t("Use these dates in your own calendar app")}
                  </button>
                </footer>
              )}
            </main>
          </Panel>

          {isDesktop === true && (
            <PanelResizeHandle
              aria-label={t("Resize tasks panel")}
              className="w-px cursor-col-resize bg-border-subtle transition-colors hover:bg-accent/40 active:bg-accent/60"
            />
          )}

          {isDesktop === true && (
            <Panel
              id="calendar-tasks"
              defaultSize={`${rightPanelWidth}px`}
              minSize="250px"
              maxSize="600px"
              groupResizeBehavior="preserve-pixel-size"
              onResize={({ inPixels }) => {
                taskPanelWidthRef.current = inPixels;
              }}
              className="flex min-w-0"
            >
              <aside className="glass-panel flex h-full w-full flex-col">
                <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4">
                  <h2 className="text-[17px] font-semibold text-text">
                    {t("Tasks")}
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setNewTaskDueAt(undefined);
                      setNewTaskOpen(true);
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-radius-md bg-action px-3 text-xs font-medium text-on-action transition-colors hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                  >
                    <PlusIcon className="h-4 w-4" aria-hidden="true" />
                    {t("New Task")}
                  </button>
                </div>
                <div className="flex min-h-0 flex-1 flex-col">
                  <AssignmentTracker surface="compact" showNewTaskButton={false} />
                </div>
              </aside>
            </Panel>
          )}
        </PanelGroup>
      </div>

      {isDesktop === false && (
        <MobileDrawer
          open={tasksOpen}
          onClose={() => setTasksOpen(false)}
          title={t("Tasks")}
          side="right"
          keepMounted
          className="lg:hidden"
          panelClassName="sm:w-[94vw] sm:max-w-md"
        >
          <AssignmentTracker surface="full" />
        </MobileDrawer>
      )}

      <DayAgendaDialog
        open={dayDetailsOpen}
        onClose={() => setDayDetailsOpen(false)}
        dateKey={selectedDate}
        onAddTask={() => openNewTask(selectedDate)}
        onRetry={() => {
          void fetchAssignments();
          void fetchExams();
          refreshCalendar();
        }}
      />
      <StudyBlockDialog
        open={adding === "block"}
        onClose={() => setAdding(null)}
        initialDate={selectedDate}
      />
      <ExamDialog
        open={adding === "exam"}
        onClose={() => setAdding(null)}
        initialDate={selectedDate}
      />
      {plannerOpen && (
        <StudyPlanDialog
          onClose={() => setPlannerOpen(false)}
          onRefresh={refreshTimeBlocks}
        />
      )}
      <CalendarSubscriptionDialog
        open={subscribeOpen}
        onClose={() => setSubscribeOpen(false)}
      />
      <NewTaskModal
        open={newTaskOpen}
        onClose={() => setNewTaskOpen(false)}
        courses={courses}
        initialDueAt={newTaskDueAt}
      />
      <MobileBottomNavigation />
    </div>
  );
}
