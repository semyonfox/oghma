import type { AssignmentFeedback } from "@/lib/canvas/assignment-feedback";
import { isRecord } from "@/lib/utils/is-record";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { AssignmentType } from "@/lib/notes/utils/assignment-type";

export interface Assignment {
  id: string;
  user_id?: string;
  canvas_domain?: string | null;
  canvas_course_id: string | null;
  canvas_assignment_id: string | null;
  title: string;
  description: string | null;
  course_name: string | null;
  course_color: string | null;
  due_at: string | null;
  previous_due_at?: string | null;
  unlock_at?: string | null;
  lock_at?: string | null;
  status: "upcoming" | "in_progress" | "done" | "late";
  estimated_hours: number | null;
  logged_hours: number;
  // study time still ahead in the calendar. only the list request returns it
  planned_minutes?: number;
  source: "canvas" | "manual";
  assignment_type: AssignmentType;
  submitted_at: string | null;
  score: number | null;
  grade?: string | null;
  graded_at?: string | null;
  feedback?: AssignmentFeedback | null;
  points_possible: number | null;
  created_at: string;
  updated_at: string;
}

export type AssignmentSort = "due" | "course";
export type AssignmentTab = "upcoming" | "done" | "late";

type CanvasSyncResult =
  | { synced: true; count: number }
  | { synced: false; code: "not_connected" | "reconnect" | "unavailable" | "partial" };

function parseSyncResult(body: unknown): CanvasSyncResult | null {
  if (!isRecord(body)) return null;
  if (body.synced === true) {
    if (typeof body.errors === "number" && body.errors > 0) {
      return { synced: false, code: body.count ? "partial" : "unavailable" };
    }
    return { synced: true, count: typeof body.count === "number" ? body.count : 0 };
  }
  if (body.synced !== false) return null;
  const code = body.code === "not_connected" || body.code === "reconnect"
    ? body.code
    : "unavailable";
  return { synced: false, code };
}

interface AssignmentState {
  assignments: Assignment[];
  loading: boolean;
  hasLoaded: boolean;
  error: string | null;
  // course names to show; empty shows every course
  courseFilter: string[];
  activeTab: AssignmentTab;
  sort: AssignmentSort;
  includeAll: boolean;
  includeArchived: boolean;

  fetchAssignments: (opts?: {
    all?: boolean;
    includeArchived?: boolean;
    quiet?: boolean;
  }) => Promise<void>;
  createAssignment: (data: Partial<Assignment>) => Promise<Assignment | null>;
  updateAssignment: (
    id: string,
    data: Partial<Assignment> & { seen_due_at?: string },
    options?: { replan?: boolean },
  ) => Promise<Assignment | null>;
  deleteAssignment: (id: string) => Promise<boolean>;
  syncFromCanvas: () => Promise<CanvasSyncResult | null>;
  setCourseFilter: (courses: string[]) => void;
  setActiveTab: (tab: AssignmentTab) => void;
  setSort: (sort: AssignmentSort) => void;
  setIncludeAll: (all: boolean) => void;
  setIncludeArchived: (value: boolean) => Promise<void>;
}

let assignmentFetchSequence = 0;

function refreshCalendarBlocks() {
  window.dispatchEvent(new CustomEvent("oghma:time-block-changed"));
}

// only does anything for people who turned study planning on. the task or exam itself
// is already saved, so a failed replan waits for the next one
export async function replanStudy() {
  await fetch("/api/study-plan", { method: "POST" }).catch(() => {});
  refreshCalendarBlocks();
}

const useAssignmentStore = create<AssignmentState>()(
  persist(
    (set, get) => ({
      assignments: [],
      loading: false,
      hasLoaded: false,
      error: null,
      courseFilter: [],
      activeTab: "upcoming",
      sort: "due",
      includeAll: false,
      includeArchived: false,

      fetchAssignments: async (opts) => {
        const requestSequence = ++assignmentFetchSequence;
        if (!opts?.quiet) set({ loading: true, error: null });
        try {
          const all = opts?.all ?? get().includeAll;
          const includeArchived = opts?.includeArchived ?? get().includeArchived;
          const params = new URLSearchParams();
          if (all) params.set("all", "1");
          if (includeArchived) params.set("includeArchived", "1");
          const query = params.toString() ? `?${params.toString()}` : "";
          const res = await fetch(`/api/assignments${query}`);
          if (!res.ok) throw new Error("fetch failed");
          const data = await res.json();
          if (requestSequence !== assignmentFetchSequence) return;
          set({ assignments: data, loading: false, hasLoaded: true, error: null });
        } catch (error) {
          if (requestSequence !== assignmentFetchSequence) return;
          if (opts?.quiet) {
            set({ loading: false });
            return;
          }
          set({
            loading: false,
            hasLoaded: true,
            error: error instanceof Error ? error.message : "fetch failed",
          });
        }
      },

      createAssignment: async (data) => {
        try {
          const res = await fetch("/api/assignments", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
          });
          if (!res.ok) return null;
          const created = await res.json();
          set((s) => ({ assignments: [created, ...s.assignments] }));
          if (created.estimated_hours !== null && created.due_at) void replanStudy();
          return created;
        } catch {
          return null;
        }
      },

      updateAssignment: async (id, data, { replan = true } = {}) => {
        try {
          const res = await fetch(`/api/assignments/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
          });
          if (!res.ok) return null;
          const updated = await res.json();
          set((s) => ({
            assignments: s.assignments.map((a) => (a.id === id ? { ...a, ...updated } : a)),
          }));
          if (replan && (data.estimated_hours !== undefined || data.due_at !== undefined)) {
            void replanStudy();
          } else if (data.status !== undefined) refreshCalendarBlocks();
          return updated;
        } catch {
          return null;
        }
      },

      deleteAssignment: async (id) => {
        try {
          const res = await fetch(`/api/assignments/${id}`, {
            method: "DELETE",
          });
          if (!res.ok) return false;
          set((s) => ({
            assignments: s.assignments.filter((a) => a.id !== id),
          }));
          void replanStudy();
          return true;
        } catch {
          return false;
        }
      },

      syncFromCanvas: async () => {
        try {
          const res = await fetch("/api/assignments/sync", { method: "POST" });
          if (!res.ok) return null;
          const result = parseSyncResult(await res.json());
          // always re-fetch after sync to pick up any status changes
          await get().fetchAssignments();
          refreshCalendarBlocks();
          return result;
        } catch {
          return null;
        }
      },

      setCourseFilter: (courses) => set({ courseFilter: courses }),
      setActiveTab: (tab) => set({ activeTab: tab }),
      setSort: (sort) => set({ sort }),
      setIncludeAll: (all) => set({ includeAll: all }),
      setIncludeArchived: async (value) => {
        set({ includeArchived: value });
        await get().fetchAssignments({
          all: get().includeAll,
          includeArchived: value,
        });
      },
    }),
    {
      name: "oghma-assignments",
      version: 1,
      // v0 kept one course name or null. finished courses now count as archived, so a
      // saved "show archived" choice is reset rather than suddenly showing old terms
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as Record<string, unknown>;
        if (version < 1) {
          const previous = state.courseFilter;
          return {
            ...state,
            courseFilter: typeof previous === "string" ? [previous] : [],
            includeArchived: false,
          };
        }
        return state;
      },
      partialize: (state) => ({
        courseFilter: state.courseFilter,
        activeTab: state.activeTab,
        sort: state.sort,
        includeAll: state.includeAll,
        includeArchived: state.includeArchived,
      }),
    },
  ),
);

export default useAssignmentStore;
