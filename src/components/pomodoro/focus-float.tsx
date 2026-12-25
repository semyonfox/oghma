"use client";

import { Transition } from "@headlessui/react";
import useKeyboardOpen from "@/lib/hooks/use-keyboard-open";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { CourseDot, FocusControls, FocusProgress } from "./focus-parts";
import useFocusTimer from "./use-focus-timer";

// globals.css places this above the dock and makes room for it
export default function FocusFloat() {
  const { t } = useI18n();
  const { active, running, complete, clock, title, courseColor, round, status, openView } = useFocusTimer();
  const keyboardOpen = useKeyboardOpen();

  return (
    <Transition show={active && !keyboardOpen} appear>
      <section
        data-focus-float
        aria-label={t("Focus session")}
        className={`fixed bottom-[var(--focus-float-bottom)] left-1/2 z-[55] flex min-h-16 w-[min(420px,calc(100%_-_28px))] -translate-x-1/2 flex-col justify-between gap-1 overflow-hidden rounded-radius-2xl p-2 shadow-float ring-[1.5px] transition-[translate,opacity] duration-200 ease-out data-closed:translate-y-4 data-closed:opacity-0 motion-reduce:transition-none sm:w-[min(640px,calc(100%_-_28px))] ${running ? "bg-accent-soft ring-accent" : "bg-surface-overlay ring-border-strong"}`}
      >
        <button
          type="button"
          onClick={openView}
          aria-label={t("Open focus view")}
          className="absolute inset-0 rounded-radius-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
        />
        <div className="pointer-events-none relative flex flex-wrap items-center pl-2">
          <div data-focus-detail className="order-first flex h-10 basis-full items-center gap-2 sm:order-none sm:min-w-0 sm:flex-1 sm:basis-0">
            <CourseDot color={courseColor} />
            <span className="line-clamp-2 min-w-0 text-sm font-semibold text-text">{title}</span>
          </div>
          <div className="min-w-0 flex-1 sm:order-first sm:mr-5 sm:flex-none">
            <p className="truncate text-xs font-medium text-text-secondary">{complete ? status : `${status} · ${round}`}</p>
            {!complete && (
              <p className={`text-2xl font-semibold leading-7 tabular-nums ${running ? "text-text" : "text-text-secondary"}`}>{clock}</p>
            )}
          </div>
          <div className="pointer-events-auto flex shrink-0">
            <FocusControls size="touch" />
          </div>
        </div>
        <div className="pointer-events-none relative px-2">
          <FocusProgress />
        </div>
      </section>
    </Transition>
  );
}
