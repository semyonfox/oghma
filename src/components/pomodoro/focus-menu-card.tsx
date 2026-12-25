"use client";

import { Transition } from "@headlessui/react";
import { ClockIcon } from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { CourseDot, FocusControls, FocusProgress } from "./focus-parts";
import useFocusTimer from "./use-focus-timer";

export default function FocusMenuCard({ rowClassName }: { rowClassName: string }) {
  const { t } = useI18n();
  const { active, running, complete, clock, title, courseColor, round, status, openView, openPicker } = useFocusTimer();

  return (
    <div
      data-focus-nav
      className={`rounded-radius-lg transition-colors duration-200 motion-reduce:transition-none ${active ? `my-1 ring-[1.5px] ${running ? "bg-accent-soft ring-accent" : "bg-surface ring-border-strong"}` : ""}`}
    >
      <button
        type="button"
        onClick={active ? openView : openPicker}
        title={active ? t("Open focus view") : undefined}
        className={`${rowClassName} ${active ? "font-semibold text-text" : "text-text-secondary hover:bg-subtle hover:text-text"}`}
      >
        <ClockIcon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{active ? status : t("Focus")}</span>
        {active && !complete && <span className="shrink-0 text-xs font-medium text-text-secondary">{round}</span>}
      </button>
      <Transition show={active}>
        <div className="grid grid-rows-[1fr] transition-[grid-template-rows,opacity] duration-200 ease-out data-closed:grid-rows-[0fr] data-closed:opacity-0 motion-reduce:transition-none">
          <div className="min-h-0 overflow-hidden">
            <div className="flex flex-col gap-2 px-2.5 pb-2.5">
              <button
                type="button"
                onClick={openView}
                aria-label={t("Open focus view")}
                className="flex w-full flex-col gap-1 rounded-radius-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
              >
                {!complete && (
                  <span className={`text-4xl font-semibold tabular-nums tracking-tight ${running ? "text-text" : "text-text-secondary"}`}>{clock}</span>
                )}
                <span className="flex items-start gap-2 text-sm font-medium text-text">
                  <span className="flex h-5 items-center"><CourseDot color={courseColor} /></span>
                  <span className="line-clamp-3 min-w-0">{title}</span>
                </span>
              </button>
              <FocusProgress />
              <div className="flex gap-1">
                <FocusControls size="menu" />
              </div>
            </div>
          </div>
        </div>
      </Transition>
    </div>
  );
}
