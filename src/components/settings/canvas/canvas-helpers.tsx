"use client";

import { ChevronDownIcon as HeroChevronDownIcon } from "@heroicons/react/24/outline";
import type { ComponentProps } from "react";

type Translate = (key: string, params?: Record<string, unknown>) => string;
export type CourseStatus = "synced" | "outOfSync" | "syncing" | "checking" | "forbidden" | "error" | "idle";

export type CanvasCourse = {
  id: string;
  name: string;
  course_code: string;
  term?: string | { id?: string; name?: string } | null;
  historical?: boolean;
  modules?: unknown[];
  canvasStatus?: string;
  canvasStatusReason?: string;
};

export const LS_SELECTED = "canvas_selected_courses";
export const LS_ERRORS = "canvas_course_errors";
export const LS_FORBIDDEN = "canvas_forbidden_courses";
export const LS_SYNCED = "canvas_synced_courses";

/** Canvas won't serve the others, so they can never be picked for import. */
export function isSelectable(course: Pick<CanvasCourse, "canvasStatus">): boolean {
  return course.canvasStatus !== "inaccessible" && course.canvasStatus !== "unavailable";
}

export function ChevronDownIcon({ className, open }: { className: string; open: boolean }) {
  return (
    <HeroChevronDownIcon
      className={`${className} transition-transform duration-200 ${open ? "rotate-180" : ""}`}
    />
  );
}

const tones = {
  success: { dot: "fill-success-500", ring: "ring-success-500/40" },
  warning: { dot: "fill-warning-500", ring: "ring-warning-500/40" },
  error: { dot: "fill-error-500", ring: "ring-error-500/40" },
  accent: { dot: "fill-accent", ring: "ring-accent/40" },
  quiet: { dot: "fill-text-tertiary", ring: "ring-border-subtle" },
};
type Badge = [tone: keyof typeof tones, label: string];

function DotBadge({ badge: [tone, label], pulse, ...props }: { badge: Badge; pulse?: boolean } & ComponentProps<"span">) {
  return (
    <span
      {...props}
      className={`inline-flex items-center gap-x-1.5 rounded-full px-2 py-1 text-xs font-medium text-text-secondary ring-1 ${tones[tone].ring}`}
    >
      <svg viewBox="0 0 6 6" aria-hidden="true" className={`size-1.5 ${tones[tone].dot} ${pulse ? "animate-pulse" : ""}`}>
        <circle r={3} cx={3} cy={3} />
      </svg>
      {label}
    </span>
  );
}

export function CourseBadge({ status, errorMsg, t }: { status: CourseStatus; errorMsg?: string; t: Translate }) {
  if (status === "idle") return null;
  const badges: Record<Exclude<CourseStatus, "idle">, Badge> = {
    synced: ["success", t("Synced")],
    outOfSync: ["warning", t("Out of sync")],
    syncing: ["accent", t("Syncing")],
    checking: ["quiet", t("Checking…")],
    forbidden: ["warning", t("Restricted")],
    error: ["error", errorMsg ?? t("Failed")],
  };
  return <DotBadge badge={badges[status]} pulse={status === "checking"} />;
}

/** Canvas enrolment availability, independent from local import state. */
export function CanvasAvailabilityBadge({ course, describedBy, t }: {
  course: Pick<CanvasCourse, "canvasStatus" | "canvasStatusReason">;
  describedBy?: string;
  t: Translate;
}) {
  const badges = new Map<string | undefined, Badge>([
    ["current", ["success", t("Current")]],
    ["past", ["quiet", t("Past")]],
    ["pending", ["warning", t("Pending")]],
    ["inaccessible", ["quiet", t("Unavailable")]],
    ["unavailable", ["quiet", t("Unavailable")]],
  ]);
  const badge = badges.get(course.canvasStatus);
  if (!badge) return null;
  return (
    <DotBadge
      badge={badge}
      aria-describedby={describedBy}
      data-canvas-status={course.canvasStatus}
      data-canvas-status-reason={course.canvasStatusReason}
    />
  );
}

/** Stage shown alongside the filename in the import log */
export function LogStatus({ status, t }: { status?: string; t: Translate }) {
  const active = "bg-accent animate-pulse";
  const map: Record<string, { dot: string; label: string }> = {
    pending: { dot: active, label: t("Queued") },
    downloading: { dot: active, label: t("downloading") },
    processing: { dot: active, label: t("Preparing file") },
    pending_extract: { dot: active, label: t("Queued for extraction") },
    indexing: { dot: active, label: t("Extracting or embedding") },
    pending_marker: { dot: active, label: t("Waiting for the document processor") },
    pending_cache: { dot: active, label: t("Waiting for a shared extraction") },
    pending_retry: { dot: active, label: t("Waiting to retry") },
    complete: { dot: "bg-success-500", label: t("Indexed") },
    forbidden: { dot: "bg-warning-500", label: t("Skipped") },
    cancelled: { dot: "bg-text-tertiary", label: t("Skipped") },
    error: { dot: "bg-error-500", label: t("Failed") },
  };
  const entry = status ? map[status] : undefined;
  if (!entry) return null;
  return (
    <span className="flex items-center gap-1.5 font-sans">
      <span className={`inline-block size-1.5 shrink-0 rounded-full ${entry.dot}`} aria-hidden="true" />
      {entry.label}
    </span>
  );
}

export function formatTime(secs: number | null | undefined) {
  if (!secs) return null;
  if (secs < 60) return `~${secs}s`;
  return `~${Math.ceil(secs / 60)}m`;
}

export function relativeTime(date: string | number | Date, t: Translate) {
  const diff = Date.now() - new Date(date).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 5) return t("just now");
  if (s < 60) return t("{count}s ago", { count: s });
  return t("{count}m ago", { count: Math.floor(s / 60) });
}
