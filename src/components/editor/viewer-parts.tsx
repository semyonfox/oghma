import type { ComponentProps, ReactNode } from "react";
import { MagnifyingGlassMinusIcon, MagnifyingGlassPlusIcon } from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";

/** an icon-only button. the label is its tooltip and what a screen reader says */
export function ToolButton({
  label,
  icon: Icon,
  iconClassName = "w-4 h-4",
  ...button
}: ComponentProps<"button"> & {
  label: string;
  icon: typeof MagnifyingGlassPlusIcon;
  iconClassName?: string;
}) {
  return (
    <button type="button" title={label} aria-label={label} {...button}>
      <Icon className={iconClassName} aria-hidden="true" />
    </button>
  );
}

export function ZoomButtons({
  zoom,
  min,
  max,
  onZoomOut,
  onZoomIn,
  className,
  percentClassName,
}: {
  zoom: number;
  /** the buttons stop working here, when given */
  min?: number;
  max?: number;
  onZoomOut: () => void;
  onZoomIn: () => void;
  className: string;
  percentClassName: string;
}) {
  const { t } = useI18n();
  return (
    <>
      <ToolButton
        label={t("Zoom out")}
        icon={MagnifyingGlassMinusIcon}
        onClick={onZoomOut}
        disabled={min !== undefined && zoom <= min}
        className={className}
      />
      <span className={`text-xs text-text-tertiary text-center ${percentClassName}`}>
        {Math.round(zoom * 100)}%
      </span>
      <ToolButton
        label={t("Zoom in")}
        icon={MagnifyingGlassPlusIcon}
        onClick={onZoomIn}
        disabled={max !== undefined && zoom >= max}
        className={className}
      />
    </>
  );
}

/** the title bar and body around an image or a video */
export function MediaFrame({ title, tools, children }: { title?: string; tools: ReactNode; children: ReactNode }) {
  return (
    <div className="h-full flex flex-col bg-surface">
      <div className="flex-shrink-0 px-4 py-3 bg-background border-b border-border-subtle flex items-center justify-between">
        <span className="text-xs text-text-tertiary">{title}</span>
        {tools}
      </div>
      {children}
    </div>
  );
}

export function MediaUnavailable({
  message,
  className = "",
  onRetry,
}: {
  message: string;
  className?: string;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  return (
    <div role="alert" className={`flex flex-col items-center gap-2 text-sm text-text-tertiary ${className}`}>
      <p>{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-11 rounded-radius-md px-3 font-semibold text-accent hover:bg-subtle"
        >
          {t("Try again")}
        </button>
      )}
    </div>
  );
}
