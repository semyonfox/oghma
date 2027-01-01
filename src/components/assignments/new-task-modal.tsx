"use client";

import { useState } from "react";
import { toast } from "sonner";
import useAssignmentStore from "@/lib/notes/state/assignments";
import type { Assignment } from "@/lib/notes/state/assignments";
import CalendarDialog from "@/components/calendar/calendar-dialog";
import FormField, { dialogBody, FormError, smallInputClass } from "@/components/calendar/form-field";
import { toLocalDateTimeValue } from "@/lib/notes/utils/calendar-date";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { dateLocale } from "@/lib/i18n/date-locale";

const OTHER_COURSE = "\0other";

interface NewTaskModalProps {
  onClose: () => void;
  courses: string[];
  initialDueAt?: string;
  assignment?: Assignment | null;
}

export default function NewTaskModal({
  onClose,
  courses,
  initialDueAt,
  assignment,
}: NewTaskModalProps) {
  const { t, activeLocale } = useI18n();
  const createAssignment = useAssignmentStore((s) => s.createAssignment);
  const updateAssignment = useAssignmentStore((s) => s.updateAssignment);
  const initial = {
    title: assignment?.title ?? "",
    courseName: assignment?.course_name ?? "",
    dueAt: assignment?.due_at ? toLocalDateTimeValue(assignment.due_at) : (initialDueAt ?? ""),
    estimatedHours: assignment?.estimated_hours?.toString() ?? "",
    description: assignment?.description ?? "",
  };
  const [title, setTitle] = useState(initial.title);
  const [courseName, setCourseName] = useState(initial.courseName);
  const [typingCourse, setTypingCourse] = useState(false);
  const [dueAt, setDueAt] = useState(initial.dueAt);
  const [estimatedHours, setEstimatedHours] = useState(initial.estimatedHours);
  const [description, setDescription] = useState(initial.description);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
          ? assignment?.due_at && dueAt === initial.dueAt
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

  return (
    <CalendarDialog
      onClose={onClose}
      closeDisabled={saving}
      dirty={
        title !== initial.title ||
        courseName !== initial.courseName ||
        description !== initial.description ||
        estimatedHours !== initial.estimatedHours ||
        dueAt !== initial.dueAt
      }
      title={assignment ? t("Edit task") : t("New Task")}
      className="sm:max-w-sm"
    >
      <form
        onSubmit={handleSubmit}
        {...dialogBody}
      >
        <FormField
          label={t("Title")}
          type="text"
          value={title}
          onChange={setTitle}
          className={smallInputClass}
          placeholder={t("Assignment name...")}
          autoFocus
          required
        />
        {typingCourse ? (
          <FormField
            key="typed"
            label={t("Course")}
            type="text"
            value={courseName}
            onChange={setCourseName}
            className={smallInputClass}
            placeholder={t("Course name...")}
            autoFocus
          />
        ) : (
          <FormField key="picked" label={t("Course")}>
            <select
              value={courseName}
              onChange={(event) => {
                const other = event.target.value === OTHER_COURSE;
                setTypingCourse(other);
                setCourseName(other ? "" : event.target.value);
              }}
              className={smallInputClass}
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
          </FormField>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField
            label={t("Due Date")}
            type="datetime-local"
            value={dueAt}
            onChange={setDueAt}
            className={smallInputClass}
          />
          <FormField
            label={t("Est. Hours")}
            type="number"
            min="0"
            step="0.5"
            value={estimatedHours}
            onChange={setEstimatedHours}
            className={smallInputClass}
            placeholder="0"
          />
        </div>
        <FormField label={t("Description")}>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={3}
            className={`${smallInputClass} resize-none`}
            placeholder={t("Optional notes...")}
          />
        </FormField>

        {error && <FormError>{error}. {t("Try again")}</FormError>}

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
    </CalendarDialog>
  );
}
