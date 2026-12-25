"use client";

import { Dialog, DialogPanel, DialogTitle } from "@headlessui/react";
import { CheckIcon, ChevronDownIcon } from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { CourseDot, FocusControls } from "./focus-parts";
import useFocusTimer from "./use-focus-timer";
import { dateLocale } from "@/lib/i18n/date-locale";

export default function FocusView() {
  const { t, activeLocale } = useI18n();
  const timer = useFocusTimer();
  const { active, viewing, closeView, running, onBreak, complete, progress, status, courseColor, courseName, phaseEndsAt } = timer;
  const done = onBreak ? timer.sessionIndex : complete ? timer.totalSessions : timer.sessionIndex;
  const endsAt = phaseEndsAt
    ? new Intl.DateTimeFormat(dateLocale(activeLocale), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(phaseEndsAt)
    : null;

  return (
    <Dialog open={active && viewing} onClose={closeView} className="relative z-[70]">
      <DialogPanel
        transition
        className={`fixed inset-0 flex flex-col overflow-y-auto overscroll-contain pb-[var(--safe-bottom)] pt-[env(safe-area-inset-top)] text-text transition-opacity duration-200 ease-out data-closed:opacity-0 motion-reduce:transition-none ${onBreak ? "bg-surface-elevated" : "bg-app-page"}`}
      >
        <div className="flex shrink-0 justify-end p-3 sm:p-5">
          <button type="button" onClick={closeView} className="ui-icon-button lg:h-11 lg:w-11" aria-label={t("Close")}>
            <ChevronDownIcon className="h-6 w-6" aria-hidden="true" />
          </button>
        </div>

        <div className="mx-auto my-auto flex w-full max-w-container-narrow flex-col items-center gap-7 px-5 pb-8 text-center">
          <div className="relative grid aspect-square w-[min(300px,72vw,44dvh)] place-items-center">
            <svg viewBox="0 0 100 100" aria-hidden="true" className="absolute inset-0 -rotate-90 rtl:-scale-y-100">
              <circle cx="50" cy="50" r="47" fill="none" strokeWidth="4" className="stroke-border" />
              <circle
                cx="50"
                cy="50"
                r="47"
                fill="none"
                strokeWidth="4"
                pathLength="1"
                strokeDasharray="1"
                strokeDashoffset={1 - progress}
                className={`transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none ${complete ? "stroke-success-500" : running ? "stroke-accent" : "stroke-text-tertiary"}`}
              />
            </svg>
            <div className="flex flex-col items-center gap-1">
              <span className={`text-base font-semibold ${running ? "text-accent" : "text-text-secondary"}`}>{status}</span>
              {complete ? (
                <CheckIcon className="h-16 w-16 text-success-700 dark:text-success-400" aria-hidden="true" />
              ) : (
                <span className="text-6xl font-semibold tabular-nums tracking-tight min-[380px]:text-7xl">{timer.clock}</span>
              )}
              {complete
                ? timer.totalMinutesLogged > 0 && <span className="text-sm text-text-secondary">{t("{count} min logged", { count: timer.totalMinutesLogged })}</span>
                : endsAt && <span className="text-sm text-text-secondary">{t("Ends at {time}", { time: endsAt })}</span>}
            </div>
          </div>

          <div className="flex flex-col items-center gap-2">
            <DialogTitle className="text-balance font-serif text-2xl font-semibold">
              {onBreak ? t("Take a break") : timer.title}
            </DialogTitle>
            {onBreak ? (
              <p className="text-balance text-text-secondary"><CourseDot color={courseColor} /> {timer.title}</p>
            ) : (
              courseName && timer.assignmentTitle && (
                <p className="text-balance text-text-secondary"><CourseDot color={courseColor} /> {courseName}</p>
              )
            )}
          </div>

          <div className="flex flex-col items-center gap-3">
            <div aria-hidden="true" className="flex gap-2">
              {Array.from({ length: timer.totalSessions }, (_, index) => (
                <span
                  key={index}
                  className={`h-2 rounded-full ${index < done ? "w-2 bg-accent" : index === done ? "w-6 bg-accent" : "w-2 bg-border-strong"}`}
                />
              ))}
            </div>
            {!complete && (
              <p className="text-sm text-text-secondary">
                <span className="font-semibold text-text">{timer.round}</span>
                {" · "}
                {timer.nextLabel}
              </p>
            )}
          </div>

          <div className="flex w-full flex-wrap justify-center gap-2">
            <FocusControls size="view" />
          </div>
        </div>
      </DialogPanel>
    </Dialog>
  );
}
