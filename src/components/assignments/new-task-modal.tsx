"use client";

import { useEffect, useId, useState } from "react";
import {
  Dialog,
  DialogBackdrop,
  DialogPanel,
  DialogTitle,
} from "@headlessui/react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import { toast } from "sonner";
import useAssignmentStore from "@/lib/notes/state/assignments";
import type { Assignment } from "@/lib/notes/state/assignments";
import useSwipeDismiss from "@/components/navigation/use-swipe-dismiss";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { dateLocale } from "@/lib/i18n/date-locale";

const OTHER_COURSE = "\0other";

interface NewTaskModalProps {
  open: boolean;
  onClose: () => void;
  courses: string[];
  initialDueAt?: string;
  assignment?: Assignment | null;
}

function toLocalDateTimeValue(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (number: number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function NewTaskModal({
  open,
  onClose,
  courses,
  initialDueAt,
  assignment,
}: NewTaskModalProps) {
  const swipe = useSwipeDismiss({ open, onClose });
  const { t, activeLocale } = useI18n();
  const createAssignment = useAssignmentStore((s) => s.createAssignment);
  const updateAssignment = useAssignmentStore((s) => s.updateAssignment);
  const formId = useId();
  const titleId = `${formId}-title`;
  const courseId = `${formId}-course`;
  const dueDateId = `${formId}-due-date`;
  const estimatedHoursId = `${formId}-estimated-hours`;
  const descriptionId = `${formId}-description`;
  const [title, setTitle] = useState("");
  const [courseName, setCourseName] = useState("");
  const [typingCourse, setTypingCourse] = useState(false);
  const [dueAt, setDueAt] = useState("");
  const [estimatedHours, setEstimatedHours] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(assignment?.title ?? "");
    setCourseName(assignment?.course_name ?? "");
    setTypingCourse(false);
    setDueAt(
      assignment?.due_at
        ? toLocalDateTimeValue(assignment.due_at)
        : (initialDueAt ?? ""),
    );
    setEstimatedHours(
      assignment?.estimated_hours == null ? "" : String(assignment.estimated_hours),
    );
    setDescription(assignment?.description ?? "");
    setError(null);
  }, [assignment, initialDueAt, open]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;

    setSaving(true);
    setError(null);
    const run = async () => {
      const data = {
        title: title.trim(),
        course_name: courseName.trim() || null,
        due_at: dueAt
          ? assignment?.due_at &&
            dueAt === toLocalDateTimeValue(assignment.due_at)
            ? assignment.due_at
            : new Date(dueAt).toISOString()
          : null,
        estimated_hours: estimatedHours ? Number(estimatedHours) : null,
        description: description || null,
      };
      const saved = assignment
        ? await updateAssignment(assignment.id, data)
        : await createAssignment(data);
      if (!saved) {
        setError(t("Something went wrong"));
        return;
      }

      const due = saved.due_at
        ? `${t("Due Date")}: ${new Intl.DateTimeFormat(dateLocale(activeLocale), {
            dateStyle: "medium",
            timeStyle: "short",
          }).format(new Date(saved.due_at))}`
        : t("No due date");
      const status =
        saved.status === "done"
          ? t("Done")
          : saved.status === "late"
            ? t("Overdue")
            : t("Upcoming");
      toast.success(
        `${assignment ? t("Task updated") : t("Task created")} · ${status} · ${due}`,
      );
      onClose();
    };
    await run()
      .finally(() => {
        setSaving(false);
      });
  };

  const inputClassName =
    "min-h-11 w-full rounded-radius-md border border-border-subtle bg-surface px-2.5 py-2 text-sm text-text-secondary placeholder:text-text-tertiary focus:border-accent/50 focus:outline-none focus:ring-1 focus:ring-accent/50";

  return (
    <Dialog open={open} onClose={onClose} className="relative z-[70]">
      <DialogBackdrop className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" />
      <div className="fixed inset-0 flex items-end justify-center sm:items-center sm:p-4">
        <DialogPanel
          {...swipe}
          data-testid="new-task-panel"
          className="flex max-h-[calc(100dvh-0.5rem)] w-full flex-col overflow-hidden rounded-t-radius-lg border border-border-subtle bg-surface-overlay shadow-xl sm:max-w-sm sm:rounded-radius-lg"
        >
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-border-subtle px-4">
            <DialogTitle className="text-sm font-medium text-text-secondary">
              {assignment ? t("Edit task") : t("New Task")}
            </DialogTitle>
            <button
              type="button"
              onClick={onClose}
              className="flex h-11 w-11 items-center justify-center rounded text-text-tertiary transition-colors hover:bg-subtle hover:text-text-secondary"
              aria-label={t("Close")}
            >
              <XMarkIcon className="h-5 w-5" />
            </button>
          </div>

          <form
            onSubmit={handleSubmit}
            className="obsidian-scrollbar min-h-0 space-y-3 overflow-y-auto p-4"
            style={{ paddingBottom: "max(1rem, var(--safe-bottom))" }}
          >
            <div>
              <label
                htmlFor={titleId}
                className="mb-1 block text-xs uppercase tracking-wider text-text-tertiary"
              >
                {t("Title")}
              </label>
              <input
                id={titleId}
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className={inputClassName}
                placeholder={t("Assignment name...")}
                autoFocus
                required
              />
            </div>

            <div>
              <label
                htmlFor={courseId}
                className="mb-1 block text-xs uppercase tracking-wider text-text-tertiary"
              >
                {t("Course")}
              </label>
              {!typingCourse && (
                <select
                  id={courseId}
                  value={courseName}
                  onChange={(event) => {
                    const other = event.target.value === OTHER_COURSE;
                    setTypingCourse(other);
                    setCourseName(other ? "" : event.target.value);
                  }}
                  className={inputClassName}
                >
                  <option value="">{t("No course")}</option>
                  {courseName && !courses.includes(courseName) && (
                    <option value={courseName}>{courseName}</option>
                  )}
                  {courses.map((course) => (
                    <option key={course} value={course}>{course}</option>
                  ))}
                  <option value={OTHER_COURSE}>{t("Another course...")}</option>
                </select>
              )}
              {typingCourse && (
                <input
                  id={courseId}
                  type="text"
                  value={courseName}
                  onChange={(event) => setCourseName(event.target.value)}
                  className={inputClassName}
                  placeholder={t("Course name...")}
                  autoFocus
                />
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label
                  htmlFor={dueDateId}
                  className="mb-1 block text-xs uppercase tracking-wider text-text-tertiary"
                >
                  {t("Due Date")}
                </label>
                <input
                  id={dueDateId}
                  type="datetime-local"
                  value={dueAt}
                  onChange={(event) => setDueAt(event.target.value)}
                  className={`${inputClassName} dark:[color-scheme:dark]`}
                />
              </div>
              <div className="min-w-0">
                <label
                  htmlFor={estimatedHoursId}
                  className="mb-1 block text-xs uppercase tracking-wider text-text-tertiary"
                >
                  {t("Est. Hours")}
                </label>
                <input
                  id={estimatedHoursId}
                  type="number"
                  min="0"
                  step="0.5"
                  value={estimatedHours}
                  onChange={(event) => setEstimatedHours(event.target.value)}
                  className={inputClassName}
                  placeholder="0"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor={descriptionId}
                className="mb-1 block text-xs uppercase tracking-wider text-text-tertiary"
              >
                {t("Description")}
              </label>
              <textarea
                id={descriptionId}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={3}
                className={`${inputClassName} resize-none`}
                placeholder={t("Optional notes...")}
              />
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-radius-md border border-error-500/30 bg-error-500/10 px-3 py-2 text-xs text-error-700 dark:text-error-300"
              >
                {error}. {t("Try again")}
              </p>
            )}

            <button
              type="submit"
              disabled={saving || !title.trim()}
              className="min-h-11 w-full rounded-radius-md bg-action py-2 text-sm font-medium text-on-action transition-colors hover:bg-action-hover disabled:opacity-50"
            >
              {saving
                ? assignment
                  ? t("Updating...")
                  : t("Creating...")
                : assignment
                  ? t("Save changes")
                  : t("Create Task")}
            </button>
          </form>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
