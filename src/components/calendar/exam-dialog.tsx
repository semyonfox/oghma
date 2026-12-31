"use client";

import { useEffect, useId, useState } from "react";
import { Dialog, DialogBackdrop, DialogTitle } from "@headlessui/react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import useAssignmentStore from "@/lib/notes/state/assignments";
import useCalendarStore, { type CalendarExam } from "@/lib/notes/state/calendar";
import useSheetClose from "@/components/navigation/use-sheet-close";
import SheetPanel from "@/components/navigation/sheet-panel";
import SheetHandle from "@/components/navigation/sheet-handle";
import useI18n from "@/lib/notes/hooks/use-i18n";

interface ExamDialogProps {
  open: boolean;
  onClose: () => void;
  initialDate: string;
  exam?: CalendarExam;
}

function toLocalValue(iso: string) {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export default function ExamDialog({ open, onClose, initialDate, exam }: ExamDialogProps) {
  const { t } = useI18n();
  const { saveExam, deleteExam } = useCalendarStore();
  const { assignments } = useAssignmentStore();
  const formId = useId();
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [courseId, setCourseId] = useState("");
  const [hours, setHours] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [removing, setRemoving] = useState(false);

  const close = useSheetClose({ onClose, disabled: saving,
    dirty: name !== (exam?.name ?? "") || date !== (exam ? toLocalValue(exam.exam_at) : `${initialDate}T09:00`) || courseId !== (exam?.canvas_course_id ?? "") || hours !== (exam?.estimated_hours?.toString() ?? ""),
  });

  const courses = new Map<string, string>();
  for (const { canvas_course_id: id, course_name: courseName } of assignments) {
    if (id && courseName) courses.set(id, courseName);
  }
  // keep a course the task list no longer mentions
  if (exam?.canvas_course_id && !courses.has(exam.canvas_course_id)) {
    courses.set(exam.canvas_course_id, exam.canvas_course_id);
  }

  useEffect(() => {
    if (!open) return;
    setName(exam?.name ?? "");
    setDate(exam ? toLocalValue(exam.exam_at) : `${initialDate}T09:00`);
    setCourseId(exam?.canvas_course_id ?? "");
    setHours(exam?.estimated_hours?.toString() ?? "");
    setError(false);
    setRemoving(false);
  }, [exam, initialDate, open]);

  const run = async (action: () => Promise<boolean>) => {
    setSaving(true);
    setError(false);
    const done = await action();
    setSaving(false);
    if (done) onClose();
    else setError(true);
  };

  const inputClassName =
    "min-h-11 w-full rounded-radius-md border border-border-subtle bg-surface px-2.5 py-2 text-base text-text-secondary focus:border-accent/50 focus:outline-none focus:ring-1 focus:ring-accent/50 lg:text-sm";
  const labelClassName = "mb-1 block text-sm font-medium text-text-secondary";

  return (
    <Dialog open={open} onClose={close} className="relative z-[70]">
      <DialogBackdrop className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" />
      <div className="fixed inset-0 flex items-end justify-center sm:items-center sm:p-4">
        <SheetPanel
          open={open} onClose={close}
          className="flex max-h-[calc(100dvh-0.5rem)] w-full flex-col overflow-hidden rounded-t-radius-lg border border-border-subtle bg-surface-overlay shadow-xl sm:max-w-sm sm:rounded-radius-lg"
        >
          <SheetHandle />
          <div data-sheet-drag className="touch-none select-none flex h-12 shrink-0 items-center justify-between border-b border-border-subtle px-4">
            <DialogTitle className="text-sm font-medium text-text-secondary">
              {exam ? t("Exam") : t("exam.add")}
            </DialogTitle>
            <button
              type="button"
              onClick={close}
              disabled={saving}
              className="flex h-11 w-11 items-center justify-center rounded-radius-md text-text-tertiary hover:bg-subtle hover:text-text-secondary"
              aria-label={t("Close")}
            >
              <XMarkIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void run(() =>
                saveExam(
                  {
                    name: name.trim(),
                    exam_at: new Date(date).toISOString(),
                    canvas_course_id: courseId || null,
                    study_map_id: exam?.study_map_id ?? null,
                    note_ids: exam?.note_ids ?? null,
                    estimated_hours: hours ? Number(hours) : null,
                  },
                  exam?.id,
                ),
              );
            }}
            className="obsidian-scrollbar min-h-0 space-y-3 overflow-y-auto p-4"
            style={{ paddingBottom: "max(1rem, var(--safe-bottom))" }}
          >
            <div>
              <label htmlFor={`${formId}-name`} className={labelClassName}>{t("exam.name")}</label>
              <input
                id={`${formId}-name`}
                value={name}
                onChange={(event) => setName(event.target.value)}
                className={inputClassName}
                maxLength={160}
                autoFocus={!exam}
                required
              />
            </div>
            <div>
              <label htmlFor={`${formId}-date`} className={labelClassName}>{t("exam.date")}</label>
              <input
                id={`${formId}-date`}
                type="datetime-local"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                className={inputClassName}
                required
              />
            </div>
            <div>
              <label htmlFor={`${formId}-course`} className={labelClassName}>{t("exam.course")}</label>
              <select
                id={`${formId}-course`}
                value={courseId}
                onChange={(event) => setCourseId(event.target.value)}
                className={inputClassName}
              >
                <option value="">{t("exam.all_courses")}</option>
                {[...courses].map(([id, courseName]) => (
                  <option key={id} value={id}>{courseName}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`${formId}-hours`} className={labelClassName}>{t("Hours to revise")}</label>
              <input
                id={`${formId}-hours`}
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                value={hours}
                onChange={(event) => setHours(event.target.value)}
                aria-describedby={`${formId}-hours-hint`}
                className={inputClassName}
              />
              <p id={`${formId}-hours-hint`} className="mt-1 text-xs text-text-tertiary">
                {t("Plan study time uses this to add revision blocks before the exam.")}
              </p>
            </div>
            {error && (
              <p role="alert" className="rounded-radius-md border border-error-500/30 bg-error-500/10 px-3 py-2 text-xs text-error-700 dark:text-error-300">
                {t("This change could not be saved. Try again.")}
              </p>
            )}
            <div className="flex gap-2">
              {exam && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setRemoving(!removing)}
                  className={`min-h-11 rounded-radius-md border border-border-subtle px-4 text-sm font-medium disabled:opacity-50 ${removing ? "text-text-secondary hover:bg-subtle" : "text-error-700 hover:bg-error-500/10 dark:text-error-300"}`}
                >
                  {removing ? t("exam.cancel") : t("exam.remove")}
                </button>
              )}
              {exam && removing ? (
                <button
                  key="confirm"
                  type="button"
                  disabled={saving}
                  onClick={() => void run(() => deleteExam(exam.id))}
                  className="min-h-11 flex-1 rounded-radius-md bg-error-600 px-4 text-sm font-medium text-white hover:bg-error-700 disabled:opacity-50"
                >
                  {t("exam.confirm_remove")}
                </button>
              ) : (
                <button
                  key="save"
                  type="submit"
                  disabled={saving || !name.trim() || !date}
                  className="min-h-11 flex-1 rounded-radius-md bg-action px-4 text-sm font-medium text-on-action hover:bg-action-hover disabled:opacity-50"
                >
                  {exam ? t("exam.save") : t("exam.add")}
                </button>
              )}
            </div>
          </form>
        </SheetPanel>
      </div>
    </Dialog>
  );
}
