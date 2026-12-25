"use client";

import useI18n from "@/lib/notes/hooks/use-i18n";
import usePomodoroStore, { phaseAfter } from "@/lib/notes/state/pomodoro";

export function formatClock(seconds: number): string {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function useFocusTimer() {
  const { t } = useI18n();
  const timer = usePomodoroStore();
  const { phase, paused, secondsRemaining, totalSeconds } = timer;
  const active = phase !== "idle";
  const complete = phase === "complete";
  const onBreak = phase === "short_break" || phase === "long_break";
  const next = phaseAfter(timer);

  return {
    ...timer,
    active,
    complete,
    onBreak,
    running: !onBreak && !complete && !paused,
    progress: complete ? 1 : totalSeconds > 0 ? Math.min(1, 1 - secondsRemaining / totalSeconds) : 0,
    clock: formatClock(secondsRemaining),
    title: timer.assignmentTitle ?? timer.courseName ?? t("Focus session"),
    round: t("Round {current} of {total}", { current: timer.sessionIndex + 1, total: timer.totalSessions }),
    status: complete
      ? t("Session finished")
      : paused
        ? t("Paused")
        : phase === "short_break"
          ? t("Short break")
          : phase === "long_break"
            ? t("Long break")
            : t("Focus"),
    nextLabel: next.phase === "complete"
      ? t("This is the last round")
      : next.phase === "focus"
        ? t("Next: {count} min of focus", { count: next.minutes })
        : t("Next: {count} min break", { count: next.minutes }),
  };
}
