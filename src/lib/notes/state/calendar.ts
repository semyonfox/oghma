import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  addDaysToDateKey,
  addMonthsToDateKey,
  formatDateKey,
  parseLocalDateKey,
} from "@/lib/notes/utils/calendar-date";
import type { AssignmentType } from "@/lib/notes/utils/assignment-type";
import { browserTimeZone } from "@/lib/quiz/time-zone";

import useAssignmentStore from "./assignments";

type CalendarView = "month" | "week";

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
  currentDate: string;
  selectedDate: string;
  timeBlocks: TimeBlock[];
  loading: boolean;
  error: string | null;
  reviewDates: Set<string>;
  examLoad: Record<string, number>;
  reviewDatesLoading: boolean;
  reviewDatesError: string | null;

  setView: (view: CalendarView) => void;
  navigateForward: () => void;
  navigateBack: () => void;
  goToToday: () => void;
  setSelectedDate: (date: string) => void;
  fetchTimeBlocks: (start: string, end: string) => Promise<void>;
  fetchReviewDates: (start: string, end: string) => Promise<void>;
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

let activeTimeBlockFetch: Map<string, boolean> | undefined;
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
  return view === "month"
    ? addMonthsToDateKey(dateKey, direction)
    : addDaysToDateKey(dateKey, direction * 7);
}

const today = formatDateKey(new Date());

const useCalendarStore = create<CalendarState>()(
  persist(
    (set, get) => ({
      // the Atlas calendar opens on the week, people can switch and it is remembered
      view: "week",
      currentDate: anchorIso(today),
      selectedDate: today,
      timeBlocks: [],
      loading: false,
      error: null,
      reviewDates: new Set<string>(),
      examLoad: {},
      reviewDatesLoading: false,
      reviewDatesError: null,

      setView: (view) => set({ view }),

      navigateForward: () => {
        const { view, selectedDate } = get();
        const nextDate = movedDate(selectedDate, view, 1);
        set({ selectedDate: nextDate, currentDate: anchorIso(nextDate) });
      },

      navigateBack: () => {
        const { view, selectedDate } = get();
        const nextDate = movedDate(selectedDate, view, -1);
        set({ selectedDate: nextDate, currentDate: anchorIso(nextDate) });
      },

      goToToday: () => {
        const date = formatDateKey(new Date());
        set({ selectedDate: date, currentDate: anchorIso(date) });
      },

      setSelectedDate: (date) => {
        if (!parseLocalDateKey(date)) return;
        set({ selectedDate: date, currentDate: anchorIso(date) });
      },

      fetchTimeBlocks: async (start, end) => {
        const completionsDuringFetch = new Map<string, boolean>();
        activeTimeBlockFetch = completionsDuringFetch;
        set({ loading: true, error: null });
        try {
          const res = await fetch(
            `/api/time-blocks?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
          );
          if (!res.ok) throw new Error("fetch failed");
          const data: TimeBlock[] = await res.json();
          if (activeTimeBlockFetch !== completionsDuringFetch) return;
          const timeBlocks = data.map((block) => {
            const completed =
              pendingCompletion.get(block.id) ?? completionsDuringFetch.get(block.id);
            return completed === undefined ? block : { ...block, completed };
          });
          set({ timeBlocks, loading: false, error: null });
        } catch (error) {
          if (activeTimeBlockFetch !== completionsDuringFetch) return;
          set({
            loading: false,
            error: error instanceof Error ? error.message : "fetch failed",
          });
        } finally {
          if (activeTimeBlockFetch === completionsDuringFetch) {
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

      createTimeBlock: async (block) => {
        try {
          const res = await fetch("/api/time-blocks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(block),
          });
          if (!res.ok) return null;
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
          set((state) => ({ timeBlocks: [...state.timeBlocks, linked] }));
          return linked;
        } catch {
          return null;
        }
      },

      moveTimeBlock: async (id, start, end) => {
        try {
          const res = await fetch(`/api/time-blocks/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ starts_at: start.toISOString(), ends_at: end.toISOString() }),
          });
          if (!res.ok) return false;
          const { starts_at, ends_at, pomodoro_count }: TimeBlock = await res.json();
          set((state) => ({
            timeBlocks: state.timeBlocks.map((block) =>
              block.id === id ? { ...block, starts_at, ends_at, pomodoro_count } : block,
            ),
          }));
          return true;
        } catch {
          return false;
        }
      },

      toggleTimeBlockCompleted: async (id) => {
        if (pendingCompletion.has(id)) return true;
        const block = get().timeBlocks.find((item) => item.id === id);
        if (!block) return false;
        const completed = !block.completed;
        pendingCompletion.set(id, completed);
        try {
          set((state) => ({
            timeBlocks: state.timeBlocks.map((item) =>
              item.id === id ? { ...item, completed } : item,
            ),
          }));

          const res = await fetch(`/api/time-blocks/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ completed }),
          });
          if (res.ok) {
            // a refresh already in flight may still return the old value
            activeTimeBlockFetch?.set(id, completed);
            return true;
          }
        } catch {
          // revert below
        } finally {
          pendingCompletion.delete(id);
        }

        set((state) => ({
          timeBlocks: state.timeBlocks.map((item) =>
            item.id === id ? { ...item, completed: block.completed } : item,
          ),
        }));
        return false;
      },

      deleteTimeBlock: async (id) => {
        try {
          const res = await fetch(`/api/time-blocks/${id}`, {
            method: "DELETE",
          });
          if (!res.ok) return false;
          set((state) => ({
            timeBlocks: state.timeBlocks.filter((block) => block.id !== id),
          }));
          return true;
        } catch {
          return false;
        }
      },
    }),
    {
      name: "oghma-calendar",
      partialize: (state) => ({ view: state.view }),
    },
  ),
);

export default useCalendarStore;
