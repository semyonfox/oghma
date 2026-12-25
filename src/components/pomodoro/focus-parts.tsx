"use client";

import { CheckIcon, ForwardIcon, PauseIcon, PlayIcon, StopIcon } from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useFocusTimer from "./use-focus-timer";

const CONTROL =
  "flex items-center justify-center gap-2 rounded-radius-md font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const PRIMARY = "bg-action text-on-action hover:bg-action-hover";
const QUIET = "text-text-secondary hover:bg-subtle hover:text-text";

const SIZES = {
  touch: "h-11 min-w-11",
  menu: "h-9 flex-1",
  view: "min-h-12 min-w-[7.5rem] flex-1 text-base sm:flex-none",
};

type Size = keyof typeof SIZES;

function Control({ size, label, icon: Icon, onClick, primary = false, named = false }: {
  size: Size;
  label: string;
  icon: typeof PlayIcon;
  onClick: () => void;
  primary?: boolean;
  named?: boolean;
}) {
  const showLabel = named || size === "view";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={showLabel ? undefined : label}
      title={showLabel ? undefined : label}
      className={`${CONTROL} ${SIZES[size]} ${primary ? PRIMARY : QUIET} ${showLabel ? "px-4" : ""}`}
    >
      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
      {showLabel && label}
    </button>
  );
}

export function FocusControls({ size }: { size: Size }) {
  const { t } = useI18n();
  const { complete, paused, pause, resume, skip, stop } = useFocusTimer();

  if (complete) return <Control size={size} label={t("Done")} icon={CheckIcon} onClick={stop} primary named />;
  return (
    <>
      <Control
        size={size}
        label={paused ? t("Resume") : t("Pause")}
        icon={paused ? PlayIcon : PauseIcon}
        onClick={paused ? resume : pause}
        primary
      />
      <Control size={size} label={t("Skip")} icon={ForwardIcon} onClick={skip} />
      <Control size={size} label={t("End session")} icon={StopIcon} onClick={stop} />
    </>
  );
}

export function CourseDot({ color }: { color: string | null }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-border-strong"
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
