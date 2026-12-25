'use client'

import dynamic from "next/dynamic";
import { useEffect, useRef } from "react";
import usePomodoroStore, { restorePomodoro } from '@/lib/notes/state/pomodoro'
import { triggerCelebration } from "@/lib/celebration";
import useFocusTimer from "./use-focus-timer";

const FocusPicker = dynamic(() => import("./focus-picker"), { ssr: false });
const FocusFloat = dynamic(() => import("./focus-float"), { ssr: false });
const FocusView = dynamic(() => import("./focus-view"), { ssr: false });

const FINISHED_FOR_MS = 6000;

/** Runs the timer for the whole app and shows the parts that aren't in the menu. */
export default function PomodoroTimerController() {
  const { phase, paused, active, complete, status, completedFocusSessions, picking, viewing, tick, stop } = useFocusTimer();
  const prevCompletedRef = useRef(completedFocusSessions);

  useEffect(() => {
    if (completedFocusSessions > prevCompletedRef.current) {
      void triggerCelebration("pomodoro");
    }
    prevCompletedRef.current = completedFocusSessions;
  }, [completedFocusSessions]);

  useEffect(() => {
    void restorePomodoro();
    // declared after the celebration effect: session storage hydrates
    // synchronously and restored progress isn't a new pomodoro
    prevCompletedRef.current = usePomodoroStore.getState().completedFocusSessions;
    // background tabs throttle intervals, so catch up as soon as the tab is back
    const catchUp = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', catchUp);
    return () => document.removeEventListener('visibilitychange', catchUp);
  }, [tick]);

  useEffect(() => {
    if (!active || complete || paused) return;
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [active, complete, paused, phase, tick]);

  useEffect(() => {
    if (!complete || viewing) return;
    const timer = setTimeout(stop, FINISHED_FOR_MS);
    return () => clearTimeout(timer);
  }, [complete, viewing, stop]);

  return (
    <>
      <p role="status" className="sr-only">{active && status}</p>
      {!active && picking && <FocusPicker />}
      <FocusFloat />
      <FocusView />
    </>
  );
}
