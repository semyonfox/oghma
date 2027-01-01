"use client";

import { useId, useState } from "react";
import useAssignmentStore from "@/lib/notes/state/assignments";
import useCalendarStore, { type CalendarExam } from "@/lib/notes/state/calendar";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { toLocalDateTimeValue } from "@/lib/notes/utils/calendar-date";
import CalendarDialog from "./calendar-dialog";
import FormField, { dialogBody, FormError, inputClass, submitClass } from "./form-field";

interface ExamDialogProps {
  onClose: () => void;
  initialDate: string;
  exam?: CalendarExam;
}

const labelClassName = "mb-1 block text-sm font-medium text-text-secondary";

export default function ExamDialog({ onClose, initialDate, exam }: ExamDialogProps) {
  const { t } = useI18n();
  const { saveExam, deleteExam } = useCalendarStore();
  const { assignments } = useAssignmentStore();
  const hintId = useId();
  const initial = {
    name: exam?.name ?? "",
    date: exam ? toLocalDateTimeValue(exam.exam_at) : `${initialDate}T09:00`,
    courseId: exam?.canvas_course_id ?? "",
    hours: exam?.estimated_hours?.toString() ?? "",
  };
  const [name, setName] = useState(initial.name);
  const [date, setDate] = useState(initial.date);
  const [courseId, setCourseId] = useState(initial.courseId);
  const [hours, setHours] = useState(initial.hours);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [removing, setRemoving] = useState(false);

  const courses = new Map<string, string>();
  for (const { canvas_course_id: id, course_name: courseName } of assignments) {
    if (id && courseName) courses.set(id, courseName);
  }
  // keep a course the task list no longer mentions
  if (exam?.canvas_course_id && !courses.has(exam.canvas_course_id)) {
    courses.set(exam.canvas_course_id, exam.canvas_course_id);
  }

  const run = async (action: () => Promise<boolean>) => {
    setSaving(true);
    setError(false);
    const done = await action();
    setSaving(false);
    if (done) onClose();
    else setError(true);
  };

  return (
    <CalendarDialog
      onClose={onClose}
      closeDisabled={saving}
      dirty={name !== initial.name || date !== initial.date || courseId !== initial.courseId || hours !== initial.hours}
      title={exam ? t("Exam") : t("exam.add")}
      className="sm:max-w-sm"
    >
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
        {...dialogBody}
      >
        <FormField
          label={t("exam.name")}
          labelClassName={labelClassName}
          value={name}
          onChange={setName}
          maxLength={160}
          autoFocus={!exam}
          required
        />
        <FormField
          label={t("exam.date")}
          labelClassName={labelClassName}
          type="datetime-local"
          value={date}
          onChange={setDate}
          required
        />
        <FormField label={t("exam.course")} labelClassName={labelClassName}>
          <select value={courseId} onChange={(event) => setCourseId(event.target.value)} className={inputClass}>
            <option value="">{t("exam.all_courses")}</option>
            {[...courses].map(([id, courseName]) => (
              <option key={id} value={id}>{courseName}</option>
            ))}
          </select>
        </FormField>
        <div>
          <FormField
            label={t("Hours to revise")}
            labelClassName={labelClassName}
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            value={hours}
            onChange={setHours}
            aria-describedby={hintId}
          />
          <p id={hintId} className="mt-1 text-xs text-text-tertiary">
            {t("Plan study time uses this to add revision blocks before the exam.")}
          </p>
        </div>
        {error && <FormError>{t("This change could not be saved. Try again.")}</FormError>}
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
              className={`${submitClass} flex-1`}
            >
              {exam ? t("exam.save") : t("exam.add")}
            </button>
          )}
        </div>
      </form>
    </CalendarDialog>
  );
}
