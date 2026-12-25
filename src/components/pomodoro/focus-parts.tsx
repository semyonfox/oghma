"use client";

import type { ReactNode } from "react";
import { CheckIcon, ForwardIcon, PauseIcon, PlayIcon, StopIcon } from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useFocusTimer from "./use-focus-timer";

const CONTROL =
  "flex items-center justify-center gap-2 rounded-radius-md font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const PRIMARY = "bg-action text-on-action hover:bg-action-hover";
const QUIET = "text-text-secondary hover:bg-subtle hover:text-text";

const SIZES = {
  touch: "h-11 w-11",
  menu: "h-9 flex-1",
  view: "min-h-12 min-w-[7.5rem] flex-1 px-4 text-base sm:flex-none",
};

export function FocusControls({ size }: { size: keyof typeof SIZES }) {
  const { t } = useI18n();
  const { complete, paused, pause, resume, skip, stop } = useFocusTimer();
  const button = (label: string, icon: ReactNode, run: () => void, style: string) => (
    <button
      type="button"
      onClick={run}
      aria-label={size === "view" ? undefined : label}
      title={size === "view" ? undefined : label}
      className={`${CONTROL} ${SIZES[size]} ${style}`}
    >
      {icon}
      {size === "view" && label}
    </button>
  );

  if (complete) return button(t("Done"), <CheckIcon className="h-5 w-5" aria-hidden="true" />, stop, PRIMARY);
  return (
    <>
      {paused
        ? button(t("Resume"), <PlayIcon className="h-5 w-5" aria-hidden="true" />, resume, PRIMARY)
        : button(t("Pause"), <PauseIcon className="h-5 w-5" aria-hidden="true" />, pause, PRIMARY)}
      {button(t("Skip"), <ForwardIcon className="h-5 w-5" aria-hidden="true" />, skip, QUIET)}
      {button(t("End session"), <StopIcon className="h-5 w-5" aria-hidden="true" />, stop, QUIET)}
    </>
  );
}

export function CourseDot({ color }: { color: string | null }) {
  return (
    <span
      aria-hidden="true"
      className="h-2.5 w-2.5 shrink-0 rounded-full bg-border-strong"
      style={color ? { backgroundColor: color } : undefined}
    />
  );
}

export function FocusProgress() {
  const { progress, running, complete } = useFocusTimer();
  return (
    <div aria-hidden="true" className="h-1 w-full overflow-hidden rounded-full bg-border">
      <div
        className={`h-full w-full origin-left rounded-full transition-[scale] duration-300 ease-out motion-reduce:transition-none rtl:origin-right ${complete ? "bg-success-500" : running ? "bg-accent" : "bg-text-tertiary"}`}
        style={{ scale: `${progress} 1` }}
      />
    </div>
  );
}
