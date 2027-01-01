import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  addDaysToDateKey,
  addMonthsToDateKey,
  formatDateKey,
  parseLocalDateKey,
} from "@/lib/notes/utils/calendar-date";
import type { AssignmentType } from "@/lib/notes/utils/assignment-type";
import type { StudyExam } from "@/lib/quiz/exams";
import { browserTimeZone } from "@/lib/quiz/time-zone";

import useAssignmentStore, { replanStudy, saveChange } from "./assignments";

export type CalendarView = "day" | "week" | "month";
export type PhoneCalendarView = "list" | CalendarView;

export type CalendarExam = Pick<
  StudyExam,
  "id" | "name" | "exam_at" | "canvas_course_id" | "study_map_id" | "note_ids" | "estimated_hours"
>;

export interface TimeBlock {
  id: string;
  assignment_id: string | null;
  title: string | null;
  starts_at: string;
  ends_at: string;
  pomodoro_count: number;
  completed: boolean;
  assignment_title?: string;
  course_name?: string;
  course_color?: string;
  assignment_type?: AssignmentType | null;
}

interface CalendarState {
  view: CalendarView;
  phoneView: PhoneCalendarView;
  currentDate: string;
  selectedDate: string;
  timeBlocks: TimeBlock[];
  exams: CalendarExam[];
  examsError: boolean;
  loading: boolean;
  error: string | null;
  reviewDates: Set<string>;
  examLoad: Record<string, number>;
  reviewDatesLoading: boolean;
  reviewDatesError: string | null;

  setView: (view: CalendarView) => void;
  setPhoneView: (view: PhoneCalendarView) => void;
  navigateForward: () => void;
  navigateBack: () => void;
  goToToday: () => void;
  setSelectedDate: (date: string) => void;
  fetchTimeBlocks: (start: string, end: string) => Promise<void>;
  fetchReviewDates: (start: string, end: string) => Promise<void>;
  fetchExams: () => Promise<void>;
  saveExam: (exam: Omit<CalendarExam, "id">, id?: string, options?: { replan?: boolean }) => Promise<boolean>;
  deleteExam: (id: string) => Promise<boolean>;
  createTimeBlock: (block: {
    assignment_id?: string;
    title?: string;
    starts_at: string;
    ends_at: string;
  }) => Promise<TimeBlock | null>;
  moveTimeBlock: (id: string, start: Date, end: Date) => Promise<boolean>;
  toggleTimeBlockCompleted: (id: string) => Promise<boolean>;
  deleteTimeBlock: (id: string) => Promise<boolean>;
}

let activeTimeBlockFetch: { completions: Map<string, boolean>; outdated: boolean } | undefined;
let examFetchSequence = 0;
let reviewDateFetchSequence = 0;
const pendingCompletion = new Map<string, boolean>();

function anchorIso(dateKey: string): string {
  const date = parseLocalDateKey(dateKey);
  if (!date) return new Date().toISOString();
  date.setHours(12, 0, 0, 0);
  return date.toISOString();
}

function movedDate(
  dateKey: string,
  view: CalendarView,
  direction: -1 | 1,
): string {
  if (view === "month") return addMonthsToDateKey(dateKey, direction);
  return addDaysToDateKey(dateKey, view === "week" ? direction * 7 : direction);
}

// a refresh already in flight may still return the blocks as they were before this write
function outdateActiveFetch() {
  if (activeTimeBlockFetch) activeTimeBlockFetch.outdated = true;
}

function refreshPlannedTime(block?: Pick<TimeBlock, "assignment_id">) {
  if (!block?.assignment_id) return;
  void useAssignmentStore.getState().fetchAssignments({ quiet: true });
}

function patchBlock(id: string, changes: Partial<TimeBlock>) {
  useCalendarStore.setState((state) => ({
    timeBlocks: state.timeBlocks.map((block) => (block.id === id ? { ...block, ...changes } : block)),
  }));
}

const today = formatDateKey(new Date());

const useCalendarStore = create<CalendarState>()(
  persist(
    (set, get) => ({
      // the Atlas calendar opens on the week, people can switch and it is remembered
      view: "week",
      phoneView: "list",
      currentDate: anchorIso(today),
      selectedDate: today,
      timeBlocks: [],
      exams: [],
      examsError: false,
      loading: false,
      error: null,
      reviewDates: new Set<string>(),
      examLoad: {},
      reviewDatesLoading: false,
      reviewDatesError: null,

      setView: (view) => set({ view }),
      setPhoneView: (phoneView) => set({ phoneView }),

      navigateForward: () => get().setSelectedDate(movedDate(get().selectedDate, get().view, 1)),
      navigateBack: () => get().setSelectedDate(movedDate(get().selectedDate, get().view, -1)),
      goToToday: () => get().setSelectedDate(formatDateKey(new Date())),

      setSelectedDate: (date) => {
        if (!parseLocalDateKey(date)) return;
        set({ selectedDate: date, currentDate: anchorIso(date) });
      },

      fetchTimeBlocks: async (start, end) => {
        const thisFetch = { completions: new Map<string, boolean>(), outdated: false };
        activeTimeBlockFetch = thisFetch;
        set({ loading: true, error: null });
        try {
          const res = await fetch(
            `/api/time-blocks?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
          );
          if (!res.ok) throw new Error("fetch failed");
          const data: TimeBlock[] = await res.json();
          if (activeTimeBlockFetch !== thisFetch) return;
          if (thisFetch.outdated) return await get().fetchTimeBlocks(start, end);
          const timeBlocks = data.map((block) => {
            const completed =
              pendingCompletion.get(block.id) ?? thisFetch.completions.get(block.id);
            return completed === undefined ? block : { ...block, completed };
          });
          set({ timeBlocks, loading: false, error: null });
        } catch (error) {
          if (activeTimeBlockFetch !== thisFetch) return;
          set({
            loading: false,
            error: error instanceof Error ? error.message : "fetch failed",
          });
        } finally {
          if (activeTimeBlockFetch === thisFetch) {
            activeTimeBlockFetch = undefined;
          }
        }
      },

      fetchReviewDates: async (start, end) => {
        const requestSequence = ++reviewDateFetchSequence;
        set({ reviewDatesLoading: true, reviewDatesError: null });
        try {
          // reviews are bucketed into calendar days in the student's own zone
          const params = new URLSearchParams({ start, end, tz: browserTimeZone() });
          const res = await fetch(`/api/quiz/review-dates?${params}`);
          if (!res.ok) throw new Error("fetch failed");
          const data = await res.json();
          if (requestSequence !== reviewDateFetchSequence) return;
          set({
            reviewDates: new Set(data.dates),
            examLoad: data.examLoad ?? {},
            reviewDatesLoading: false,
            reviewDatesError: null,
          });
        } catch (error) {
          if (requestSequence !== reviewDateFetchSequence) return;
          set({
            reviewDatesLoading: false,
            reviewDatesError:
              error instanceof Error ? error.message : "fetch failed",
          });
        }
      },

      fetchExams: async () => {
        const requestSequence = ++examFetchSequence;
        try {
          const res = await fetch(`/api/quiz/exams?tz=${encodeURIComponent(browserTimeZone())}`);
          if (!res.ok) throw new Error("fetch failed");
          const exams: CalendarExam[] = await res.json();
          if (requestSequence !== examFetchSequence) return;
          set({ exams, examsError: false });
        } catch {
          if (requestSequence === examFetchSequence) set({ examsError: true });
        }
      },

      saveExam: async (exam, id, { replan = true } = {}) =>
        !!(await saveChange(id ? "PUT" : "POST", id ? `/api/quiz/exams/${id}` : "/api/quiz/exams", exam, async () => {
          if (replan) void replanStudy();
          await get().fetchExams();
          return true;
        })),

      deleteExam: async (id) =>
        !!(await saveChange("DELETE", `/api/quiz/exams/${id}`, undefined, () => {
          set((state) => ({ exams: state.exams.filter((exam) => exam.id !== id) }));
          void get().fetchExams();
          void replanStudy();
          return true;
        })),

      createTimeBlock: (block) =>
        saveChange("POST", "/api/time-blocks", block, async (res) => {
          const created = await res.json();
          const assignment = useAssignmentStore.getState().assignments.find(
            (item) => item.id === block.assignment_id,
          );
          const linked = assignment ? {
            ...created,
            assignment_title: assignment.title,
            course_name: assignment.course_name ?? undefined,
            course_color: assignment.course_color ?? undefined,
            assignment_type: assignment.assignment_type,
          } : created;
          outdateActiveFetch();
          set((state) => ({
            timeBlocks: [...state.timeBlocks.filter((item) => item.id !== linked.id), linked],
          }));
          refreshPlannedTime(linked);
          return linked;
        }),

      moveTimeBlock: async (id, start, end) => {
        const times = { starts_at: start.toISOString(), ends_at: end.toISOString() };
        return !!(await saveChange("PATCH", `/api/time-blocks/${id}`, times, async (res) => {
          const { starts_at, ends_at, pomodoro_count }: TimeBlock = await res.json();
          outdateActiveFetch();
          patchBlock(id, { starts_at, ends_at, pomodoro_count });
          refreshPlannedTime(get().timeBlocks.find((block) => block.id === id));
          return true;
        }));
      },

      toggleTimeBlockCompleted: async (id) => {
        if (pendingCompletion.has(id)) return true;
        const block = get().timeBlocks.find((item) => item.id === id);
        if (!block) return false;
        const completed = !block.completed;
        pendingCompletion.set(id, completed);
        try {
          patchBlock(id, { completed });

          const res = await fetch(`/api/time-blocks/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ completed }),
          });
          if (res.ok) {
            activeTimeBlockFetch?.completions.set(id, completed);
            refreshPlannedTime(block);
            return true;
          }
        } catch {
          // revert below
        } finally {
          pendingCompletion.delete(id);
        }

        patchBlock(id, { completed: block.completed });
        return false;
      },

      deleteTimeBlock: async (id) => {
        const removed = get().timeBlocks.find((block) => block.id === id);
        return !!(await saveChange("DELETE", `/api/time-blocks/${id}`, undefined, () => {
          outdateActiveFetch();
          set((state) => ({ timeBlocks: state.timeBlocks.filter((block) => block.id !== id) }));
          refreshPlannedTime(removed);
          return true;
        }));
      },
    }),
    {
      name: "oghma-calendar",
      partialize: (state) => ({ view: state.view, phoneView: state.phoneView }),
    },
  ),
);

export default useCalendarStore;
