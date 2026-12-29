"use client";

import { useState } from "react";
import { Dialog, DialogPanel, DialogTitle } from "@headlessui/react";
import { MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { toast } from "sonner";
import SheetHandle from "@/components/navigation/sheet-handle";
import useSwipeDismiss from "@/components/navigation/use-swipe-dismiss";
import useI18n from "@/lib/notes/hooks/use-i18n";
import type { CourseSetting } from "@/lib/notes/state/courses";

export interface CourseVisibilityItem {
  courseId: string;
  courseName: string;
  isActive: boolean;
  contextText?: string | null;
  hasDueItems?: boolean;
}

export interface CourseVisibilityItemSource {
  courseId: string;
  courseName: string | null;
  isActive?: boolean;
  contextText?: string | null;
  hasDueItems?: boolean;
}

interface CourseVisibilityManagerProps {
  items: CourseVisibilityItem[];
  onToggleCourse: (item: CourseVisibilityItem, nextActive: boolean) => Promise<void>;
  onArchiveAllNoDue?: (items: CourseVisibilityItem[]) => Promise<void>;
  onRestoreAll?: (items: CourseVisibilityItem[]) => Promise<void>;
  inline?: boolean;
}

interface CourseVisibilityDialogProps extends CourseVisibilityManagerProps {
  open: boolean;
  onClose: () => void;
}

interface CourseVisibilitySectionProps {
  items: CourseVisibilityItem[];
  sectionCardClass: string;
  label: string;
  emptyLabel: string;
  actionLabel: string;
  actionAriaLabel: (courseName: string) => string;
  actionClassName: string;
  nextActive: boolean;
  busyCourseId: string | null;
  bulkBusy: false | "archive" | "restore";
  savingLabel: string;
  onToggle: (item: CourseVisibilityItem, nextActive: boolean) => Promise<void>;
}

function sortItems(items: CourseVisibilityItem[]) {
  return [...items].sort((a, b) =>
    a.courseName.localeCompare(b.courseName, undefined, { sensitivity: "base" }),
  );
}

function resolveCourseName(courseId: string, ...names: Array<string | null | undefined>) {
  for (const name of names) {
    const trimmed = name?.trim();
    if (trimmed && trimmed !== courseId && trimmed !== `Course ${courseId}`) {
      return trimmed;
    }
  }
  return `Course ${courseId}`;
}

export function mergeCourseVisibilityItems(
  sources: CourseVisibilityItemSource[],
  settings: CourseSetting[],
): CourseVisibilityItem[] {
  const merged = new Map<string, CourseVisibilityItem>();

  for (const setting of settings) {
    merged.set(setting.canvasCourseId, {
      courseId: setting.canvasCourseId,
      courseName: resolveCourseName(setting.canvasCourseId, setting.courseName),
      isActive: setting.isActive,
    });
  }

  for (const source of sources) {
    const existing = merged.get(source.courseId);
    merged.set(source.courseId, {
      courseId: source.courseId,
      courseName: resolveCourseName(source.courseId, source.courseName, existing?.courseName),
      isActive: existing?.isActive ?? source.isActive ?? true,
      contextText: source.contextText ?? existing?.contextText ?? null,
      hasDueItems: source.hasDueItems ?? existing?.hasDueItems,
    });
  }

  return sortItems(Array.from(merged.values()));
}

export function groupCourseVisibilityItems(
  items: CourseVisibilityItem[],
  query: string,
) {
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = normalizedQuery
    ? items.filter((item) => item.courseName.toLowerCase().includes(normalizedQuery))
    : items;

  return {
    active: sortItems(filtered.filter((item) => item.isActive)),
    archived: sortItems(filtered.filter((item) => !item.isActive)),
  };
}

function CourseVisibilitySection({
  items,
  sectionCardClass,
  label,
  emptyLabel,
  actionLabel,
  actionAriaLabel,
  actionClassName,
  nextActive,
  busyCourseId,
  bulkBusy,
  savingLabel,
  onToggle,
}: CourseVisibilitySectionProps) {
  return (
    <section className={sectionCardClass}>
      <div className="border-b border-border-subtle px-4 py-3">
        <div className="text-xs font-semibold uppercase tracking-wider text-text-tertiary">
          {label}
        </div>
      </div>
      {items.length === 0 ? (
        <div className="px-4 py-4 text-sm text-text-tertiary">{emptyLabel}</div>
      ) : (
        <div className="divide-y divide-border-subtle">
          {items.map((item) => (
            <div
              key={item.courseId}
              className="flex items-center justify-between gap-3 px-4 py-3"
            >
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-text">
                  {item.courseName}
                </div>
                {item.contextText && (
                  <div className="mt-1 text-xs text-text-tertiary">
                    {item.contextText}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => onToggle(item, nextActive)}
                disabled={busyCourseId === item.courseId || bulkBusy !== false}
                className={actionClassName}
                aria-label={actionAriaLabel(item.courseName)}
              >
                {busyCourseId === item.courseId ? savingLabel : actionLabel}
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function CourseVisibilityManager({
  items,
  onToggleCourse,
  onArchiveAllNoDue,
  onRestoreAll,
  inline = false,
}: CourseVisibilityManagerProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [busyCourseId, setBusyCourseId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState<false | "archive" | "restore">(false);
  const grouped = groupCourseVisibilityItems(items, query);

  const archivableNoDue = grouped.active.filter((item) => item.hasDueItems === false);
  const sectionCardClass = inline
    ? "rounded-radius-xl border border-border bg-surface"
    : "rounded-radius-xl border border-border bg-surface";

  const handleToggle = async (item: CourseVisibilityItem, nextActive: boolean) => {
    setBusyCourseId(item.courseId);
    await onToggleCourse(item, nextActive)
      .catch(() => {
        toast.error(
          nextActive
            ? t("Could not restore this course. Please try again.")
            : t("Could not archive this course. Please try again."),
        );
      })
      .finally(() => {
        setBusyCourseId(null);
      });
  };

  const handleBulk = async (
    mode: "archive" | "restore",
    handler: ((batch: CourseVisibilityItem[]) => Promise<void>) | undefined,
    batch: CourseVisibilityItem[],
  ) => {
    if (!handler || batch.length === 0) return;
    setBulkBusy(mode);
    await handler(batch)
      .catch(() => {
        toast.error(
          mode === "archive"
            ? t("Could not archive the selected courses. Please try again.")
            : t("Could not restore the selected courses. Please try again."),
        );
      })
      .finally(() => {
        setBulkBusy(false);
      });
  };

  return (
    <div className="space-y-4">
      <div className="relative">
        <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-tertiary" />
        <input
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={t("Search courses")}
          placeholder={t("search_courses.placeholder")}
          className="w-full rounded-radius-md border border-border bg-input px-9 py-2 text-base text-text placeholder:text-text-tertiary focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/50 sm:text-sm"
        />
      </div>

      {(onArchiveAllNoDue || onRestoreAll) && (
        <div className="flex flex-wrap gap-2">
          {onArchiveAllNoDue && archivableNoDue.length > 0 && (
            <button
              type="button"
              onClick={() => handleBulk("archive", onArchiveAllNoDue, archivableNoDue)}
              disabled={bulkBusy !== false}
              className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-50"
            >
              {bulkBusy === "archive"
                ? t("Archiving...")
                : t("Archive all with no due items")}
            </button>
          )}
          {onRestoreAll && grouped.archived.length > 0 && (
            <button
              type="button"
              onClick={() => handleBulk("restore", onRestoreAll, grouped.archived)}
              disabled={bulkBusy !== false}
              className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-50"
            >
              {bulkBusy === "restore"
                ? t("Restoring...")
                : t("Restore all archived")}
            </button>
          )}
        </div>
      )}

      <CourseVisibilitySection
        items={grouped.active}
        sectionCardClass={sectionCardClass}
        label={t("Active")}
        emptyLabel={t("No active courses match this search.")}
        actionLabel={t("Archive")}
        actionAriaLabel={(course) => t("Archive {course}", { course })}
        actionClassName="shrink-0 rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent-soft-text transition-colors hover:bg-subtle-hover disabled:cursor-not-allowed disabled:opacity-50"
        nextActive={false}
        busyCourseId={busyCourseId}
        bulkBusy={bulkBusy}
        savingLabel={t("Saving...")}
        onToggle={handleToggle}
      />

      <CourseVisibilitySection
        items={grouped.archived}
        sectionCardClass={sectionCardClass}
        label={t("Archived")}
        emptyLabel={t("No archived courses match this search.")}
        actionLabel={t("Restore")}
        actionAriaLabel={(course) => t("Restore {course}", { course })}
        actionClassName="shrink-0 rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold text-text-secondary transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-50"
        nextActive
        busyCourseId={busyCourseId}
        bulkBusy={bulkBusy}
        savingLabel={t("Saving...")}
        onToggle={handleToggle}
      />
    </div>
  );
}

export function CourseVisibilityDialog({
  open,
  onClose,
  ...props
}: CourseVisibilityDialogProps) {
  const swipe = useSwipeDismiss({ open, onClose });
  const { t } = useI18n();

  return (
    <Dialog open={open} onClose={onClose} className="relative z-[70]">
      <div className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" aria-hidden="true" />
      <div className="fixed inset-0 flex items-end justify-center sm:items-center sm:p-4">
        <DialogPanel {...swipe} className="flex max-h-[calc(100dvh-0.5rem)] w-full flex-col overflow-hidden rounded-t-radius-2xl border border-border bg-surface-overlay shadow-float sm:max-w-2xl sm:rounded-radius-2xl">
          <SheetHandle />
          <div className="flex items-start justify-between border-b border-border-subtle px-5 py-4">
            <div>
              <DialogTitle className="font-serif text-lg font-semibold tracking-tight text-text">
                {t("Manage course visibility")}
              </DialogTitle>
              <p className="mt-1 text-sm text-text-tertiary">
                {t("Hide archived courses by default and bring them back when you need to look back.")}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-radius-md text-text-tertiary transition-colors hover:bg-subtle hover:text-text-secondary"
              aria-label={t("Close")}
            >
              <XMarkIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <div
            className="min-h-0 flex-1 overflow-y-auto px-5 py-5"
            style={{ paddingBottom: "max(1.25rem, var(--safe-bottom))" }}
          >
            <CourseVisibilityManager {...props} />
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  );
}

export default CourseVisibilityManager;
