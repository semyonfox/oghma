import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type PomodoroPhase =
  | "idle"
  | "focus"
  | "short_break"
  | "long_break"
  | "complete";

interface PomodoroState {
  phase: PomodoroPhase;
  paused: boolean;
  assignmentId: string | null;
  assignmentTitle: string | null;
  courseName: string | null;
  courseColor: string | null;
  timeBlockId: string | null;

  // a running phase ends at a wall-clock instant, so throttled background tabs
  // and reloads can't drift it. null while paused or idle
  phaseEndsAt: number | null;
  // chosen length of one round. breaks are a fifth of it, so 25 gives 5
  focusMinutes: number;
  // length of the current phase, for the progress bar
  totalSeconds: number;
  // display value while running, source of truth while paused
  secondsRemaining: number;

  sessionIndex: number;
  totalSessions: number;
  completedFocusSessions: number;
  totalMinutesLogged: number;

  // current pomodoro server-side session id
  activeSessionId: string | null;
  // bumped for every focus phase so a slow start request can't attach its
  // session to a later phase
  focusRun: number;
  picking: boolean;
  viewing: boolean;

  openView: () => void;
  closeView: () => void;
  openPicker: () => void;
  closePicker: () => void;
  start: (opts: {
    assignmentId?: string;
    assignmentTitle?: string;
    courseName?: string;
    courseColor?: string;
    timeBlockId?: string;
    sessions?: number;
    minutes?: number;
  }) => Promise<void>;
  tick: () => void;
  pause: () => void;
  resume: () => void;
  skip: () => void;
  stop: () => void;
  completePhase: () => void;
}

/** fired with the minutes logged when a focus round ends before its time is up */
export const FOCUS_ENDED_EARLY = "oghma:focus-ended-early";

export const SESSION_LENGTHS = [15, 25, 50] as const;
const DEFAULT_MINUTES = 25;
const SESSIONS_PER_LONG_BREAK = 4;
const DEFAULT_SESSIONS = 6;
// a phase that ran out this long before the page came back was abandoned
const ABANDONED_AFTER_MS = 10 * 60_000;

function secondsUntil(endsAt: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

type Progress = Pick<PomodoroState, "phase" | "sessionIndex" | "totalSessions" | "focusMinutes">;

export function phaseAfter({ phase, sessionIndex, totalSessions, focusMinutes }: Progress): {
  phase: PomodoroPhase;
  minutes: number;
} {
  if (phase !== "focus") return { phase: "focus", minutes: focusMinutes };
  const finished = sessionIndex + 1;
  if (finished >= totalSessions) return { phase: "complete", minutes: 0 };
  return finished % SESSIONS_PER_LONG_BREAK === 0
    ? { phase: "long_break", minutes: (focusMinutes / 5) * 3 }
    : { phase: "short_break", minutes: focusMinutes / 5 };
}

function readSessionId(data: unknown): string | null {
  if (!data || typeof data !== "object" || !("id" in data)) return null;
  return typeof data.id === "string" ? data.id : null;
}

function readLoggedMinutes(data: unknown): number {
  if (!data || typeof data !== "object" || !("logged_minutes" in data)) return 0;
  return typeof data.logged_minutes === "number" ? data.logged_minutes : 0;
}

function announceEarlyEnd(minutes: number): void {
  window.dispatchEvent(new CustomEvent<number>(FOCUS_ENDED_EARLY, { detail: minutes }));
}

function endServerSession(id: string, completed: boolean, minutes = 0): void {
  // keepalive lets the request finish when the tab is closing
  fetch("/api/pomodoro", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(minutes > 0 ? { id, completed, minutes } : { id, completed }),
    keepalive: true,
  })
    .then(async (response) => {
      if (!response.ok) return;
      if (completed || minutes > 0) window.dispatchEvent(new CustomEvent("oghma:time-block-changed"));
      const logged = minutes > 0 ? readLoggedMinutes(await response.json()) : 0;
      if (logged > 0) announceEarlyEnd(logged);
    })
    .catch(() => {});
}

// the task stays readable while the timer card animates away. start replaces it
const IDLE_STATE = {
  phase: "idle",
  paused: false,
  viewing: false,
  phaseEndsAt: null,
  activeSessionId: null,
} satisfies Partial<PomodoroState>;

const usePomodoroStore = create<PomodoroState>()(
  persist(
    (set, get) => {
      // the server session is bookkeeping only, so the timer runs without it
      const openServerSession = async (run: number): Promise<void> => {
        const { assignmentId, timeBlockId, focusMinutes } = get();
        let sessionId: string | null = null;
        try {
          const res = await fetch("/api/pomodoro", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              assignment_id: assignmentId,
              time_block_id: timeBlockId,
              duration_mins: focusMinutes,
              type: "focus",
            }),
          });
          if (res.ok) sessionId = readSessionId(await res.json());
        } catch {
          // keep the local timer running
        }
        if (!sessionId) return;

        const current = get();
        if (
          current.phase === "focus" &&
          current.focusRun === run &&
          current.activeSessionId === null
        ) {
          set({ activeSessionId: sessionId });
        } else {
          endServerSession(sessionId, false);
        }
      };

      // logs the minutes worked in a round that is cut short. returns them
      const endRoundEarly = (): number => {
        const { phase, activeSessionId, assignmentId, phaseEndsAt, secondsRemaining, focusMinutes } = get();
        if (phase !== "focus") return 0;
        const left = phaseEndsAt ? secondsUntil(phaseEndsAt) : secondsRemaining;
        const minutes = Math.floor((focusMinutes * 60 - left) / 60);
        if (activeSessionId) endServerSession(activeSessionId, false, minutes);
        if (minutes < 1 && assignmentId) announceEarlyEnd(0);
        return minutes;
      };

      const advance = (completedNaturally: boolean): void => {
        const state = get();
        const next = phaseAfter(state);
        const seconds = next.minutes * 60;

        if (state.phase === "focus") {
          if (completedNaturally && state.activeSessionId) endServerSession(state.activeSessionId, true);
          const worked = completedNaturally ? state.focusMinutes : endRoundEarly();
          const completedFocusSessions =
            state.completedFocusSessions + (completedNaturally ? 1 : 0);
          const totalMinutesLogged = state.totalMinutesLogged + worked;

          if (next.phase === "complete") {
            set({
              phase: "complete",
              paused: false,
              completedFocusSessions,
              totalMinutesLogged,
              secondsRemaining: 0,
              phaseEndsAt: null,
              activeSessionId: null,
            });
            return;
          }

          set({
            phase: next.phase,
            paused: false,
            completedFocusSessions,
            totalMinutesLogged,
            sessionIndex: state.sessionIndex + 1,
            phaseEndsAt: Date.now() + seconds * 1000,
            totalSeconds: seconds,
            secondsRemaining: seconds,
            activeSessionId: null,
          });
          return;
        }

        if (state.phase === "short_break" || state.phase === "long_break") {
          const run = state.focusRun + 1;
          set({
            phase: "focus",
            paused: false,
            phaseEndsAt: Date.now() + seconds * 1000,
            totalSeconds: seconds,
            secondsRemaining: seconds,
            activeSessionId: null,
            focusRun: run,
          });
          void openServerSession(run);
        }
      };

      return {
        ...IDLE_STATE,
        assignmentId: null,
        assignmentTitle: null,
        courseName: null,
        courseColor: null,
        timeBlockId: null,
        focusMinutes: DEFAULT_MINUTES,
        totalSeconds: DEFAULT_MINUTES * 60,
        secondsRemaining: DEFAULT_MINUTES * 60,
        sessionIndex: 0,
        totalSessions: DEFAULT_SESSIONS,
        completedFocusSessions: 0,
        totalMinutesLogged: 0,
        focusRun: 0,
        picking: false,

        openView: () => {
          if (get().phase !== "idle") set({ viewing: true });
        },
        closeView: () => set({ viewing: false }),
        openPicker: () => {
          if (get().phase === "idle") set({ picking: true });
        },
        closePicker: () => set({ picking: false }),

        start: async (opts) => {
          const previous = get();
          endRoundEarly();

          const run = previous.focusRun + 1;
          const focusMinutes = opts.minutes ?? DEFAULT_MINUTES;
          // state flips first so the UI responds and repeat clicks see a running timer
          set({
            picking: false,
            phase: "focus",
            paused: false,
            assignmentId: opts.assignmentId ?? null,
            assignmentTitle: opts.assignmentTitle ?? null,
            courseName: opts.courseName ?? null,
            courseColor: opts.courseColor ?? null,
            timeBlockId: opts.timeBlockId ?? null,
            phaseEndsAt: Date.now() + focusMinutes * 60 * 1000,
            focusMinutes,
            totalSeconds: focusMinutes * 60,
            secondsRemaining: focusMinutes * 60,
            sessionIndex: 0,
            totalSessions: opts.sessions ?? DEFAULT_SESSIONS,
            completedFocusSessions: 0,
            totalMinutesLogged: 0,
            activeSessionId: null,
            focusRun: run,
          });
          await openServerSession(run);
        },

        tick: () => {
          const { phase, paused, phaseEndsAt, secondsRemaining } = get();
          if (phase === "idle" || phase === "complete" || paused || !phaseEndsAt)
            return;

          const remaining = secondsUntil(phaseEndsAt);
          if (remaining <= 0) {
            advance(true);
          } else if (remaining !== secondsRemaining) {
            set({ secondsRemaining: remaining });
          }
        },

        pause: () => {
          const { phaseEndsAt, paused } = get();
          if (paused || !phaseEndsAt) return;
          set({
            paused: true,
            phaseEndsAt: null,
            secondsRemaining: secondsUntil(phaseEndsAt),
          });
        },

        resume: () => {
          const { paused, secondsRemaining } = get();
          if (!paused) return;
          set({
            paused: false,
            phaseEndsAt: Date.now() + secondsRemaining * 1000,
          });
        },

        skip: () => advance(false),

        stop: () => {
          endRoundEarly();
          set(IDLE_STATE);
        },

        completePhase: () => advance(true),
      };
    },
    {
      name: "oghma-pomodoro",
      // per tab, so a reload resumes the timer but two tabs never run (and
      // log) the same pomodoro
      storage: createJSONStorage(() => sessionStorage),
      // the controller rehydrates after mount to keep SSR markup stable
      skipHydration: true,
      partialize: (state) => ({
        phase: state.phase,
        paused: state.paused,
        assignmentId: state.assignmentId,
        assignmentTitle: state.assignmentTitle,
        courseName: state.courseName,
        courseColor: state.courseColor,
        timeBlockId: state.timeBlockId,
        phaseEndsAt: state.phaseEndsAt,
        focusMinutes: state.focusMinutes,
        totalSeconds: state.totalSeconds,
        secondsRemaining: state.secondsRemaining,
        sessionIndex: state.sessionIndex,
        totalSessions: state.totalSessions,
        completedFocusSessions: state.completedFocusSessions,
        totalMinutesLogged: state.totalMinutesLogged,
        activeSessionId: state.activeSessionId,
        focusRun: state.focusRun,
      }),
    },
  ),
);

/**
 * Restores a timer saved in this tab and catches it up to the wall clock.
 * A phase that ended long before the page came back is treated as abandoned.
 */
export async function restorePomodoro(): Promise<void> {
  await usePomodoroStore.persist.rehydrate();
  const { phase, paused, phaseEndsAt, activeSessionId, tick } = usePomodoroStore.getState();
  const running = phase !== "idle" && phase !== "complete" && !paused;
  if (running && (!phaseEndsAt || phaseEndsAt < Date.now() - ABANDONED_AFTER_MS)) {
    // nobody was there to work it, so it logs nothing
    if (activeSessionId) endServerSession(activeSessionId, false);
    usePomodoroStore.setState(IDLE_STATE);
    return;
  }
  tick();
}

export default usePomodoroStore;
