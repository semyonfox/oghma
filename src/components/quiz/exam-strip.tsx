"use client";

import { useEffect, useState } from "react";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { replanStudy } from "@/lib/notes/state/assignments";
import { browserTimeZone } from "@/lib/quiz/time-zone";
import type { QuizDashboardCourse } from "@/lib/quiz/types";
import type { loadExamPlans } from "@/lib/quiz/exams";
import { dateLocale } from "@/lib/i18n/date-locale";

type Exam = Awaited<ReturnType<typeof loadExamPlans>>[number];
interface ExamForm {
  id?: string;
  name: string;
  date: string;
  course: string;
  map: string;
  notes: string[] | null;
}
const emptyForm: ExamForm = { name: "", date: "", course: "", map: "", notes: null };
// text-base on phones stops iOS zooming into focused inputs
const field =
  "min-w-0 w-full min-h-11 rounded-radius-md border border-border bg-background px-2.5 text-base text-text sm:min-h-9 sm:text-sm";
const label = "grid min-w-0 gap-1 text-xs font-medium text-text-secondary";
const rowAction =
  "rounded-radius-md px-2 py-1 text-text-secondary transition-colors hover:bg-subtle hover:text-text disabled:opacity-50";

function calendarDaysUntil(at: string) {
  const midnight = (date: Date) => date.setHours(0, 0, 0, 0);
  return Math.round((midnight(new Date(at)) - midnight(new Date())) / 86_400_000);
}

export default function ExamStrip({
  courses,
  onReview,
  disabled,
}: {
  courses: QuizDashboardCourse[];
  onReview: (id: string) => void;
  disabled: boolean;
}) {
  const { t, activeLocale } = useI18n();
  const [exams, setExams] = useState<Exam[]>([]);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [form, setForm] = useState<ExamForm | null>(null);
  const [noteQuery, setNoteQuery] = useState("");
  const [noteOptions, setNoteOptions] = useState<
    { id: string; title: string }[]
  >([]);
  const [maps, setMaps] = useState<{ id: string; name: string }[]>([]);

  const relativeDay = new Intl.RelativeTimeFormat(activeLocale, { numeric: "auto" });

  async function reload() {
    const res = await fetch(
      `/api/quiz/exams?tz=${encodeURIComponent(browserTimeZone())}`,
    );
    if (!res.ok) throw new Error("load failed");
    setExams(await res.json());
  }
  useEffect(() => {
    void reload().catch(() => setError(true));
    void fetch("/api/study-maps")
      .then(async (res) => {
        if (res.ok) setMaps(await res.json());
      })
      .catch(() => setError(true));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetch(
        `/api/notes?fields=id,title&limit=50&q=${encodeURIComponent(noteQuery)}`,
        { signal: controller.signal },
      )
        .then(async (res) => {
          if (res.ok) setNoteOptions(await res.json());
        })
        .catch(() => {});
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [noteQuery]);
  const update = (changes: Partial<ExamForm>) =>
    setForm((current) => current && { ...current, ...changes });
  const toggleNote = (id: string) => setForm((current) => current && {
    ...current,
    notes: current.notes?.includes(id)
      ? current.notes.filter((note) => note !== id)
      : [...(current.notes ?? []), id],
  });
  function edit(exam: Exam) {
    const local = new Date(exam.exam_at);
    setForm({
      id: exam.id,
      name: exam.name,
      date: new Date(local.getTime() - local.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16),
      course: exam.canvas_course_id ?? "",
      map: exam.study_map_id ?? "",
      notes: exam.note_ids,
    });
  }
  async function save(request: () => Promise<Response>, closeForm: boolean) {
    setBusy(true);
    setError(false);
    try {
      const res = await request();
      if (!res.ok) setError(true);
      else {
        if (closeForm) setForm(null);
        void replanStudy();
        await reload();
      }
    } catch {
      setError(true);
    }
    setBusy(false);
  }
  return (
    <section
      className="mb-6 rounded-radius-xl border border-border bg-surface px-4 py-3"
      aria-label={t("exam.title")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-text">{t("exam.title")}</h2>
          <p className="max-w-[70ch] text-xs leading-normal text-text-tertiary">{t("exam.read_only")}</p>
        </div>
        {!form && (
          <button
            type="button"
            className="min-h-11 shrink-0 rounded-radius-md border border-border px-3 text-sm font-medium text-text transition-colors hover:bg-subtle sm:min-h-8"
            onClick={() => setForm(emptyForm)}
          >
            {t("exam.add")}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-error-700 dark:text-error-300">
          {t("exam.error")}
        </p>
      )}
      <div className="mt-2 divide-y divide-border-subtle empty:hidden">
        {exams.map((exam) => (
          <div
            key={exam.id}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <div>
              <p className="font-medium text-text">
                {exam.name}{" "}
                <time
                  className="text-sm text-text-secondary"
                  dateTime={exam.exam_at}
                >
                  {new Date(exam.exam_at).toLocaleDateString(dateLocale(activeLocale), {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </time>
              </p>
              <p className="text-sm text-text-secondary">
                {t("exam.summary", {
                  count: exam.plan.total,
                  when: relativeDay.format(calendarDaysUntil(exam.exam_at), "day"),
                })}
              </p>
              {exam.weighted && (
                <p className="text-xs text-text-secondary">{t("exam.weighted")}</p>
              )}
              {exam.plan.impossible && (
                <p className="mt-1 text-sm text-text">{t("exam.impossible")}</p>
              )}
            </div>
            <div className={`flex text-sm ${removing === exam.id ? "gap-3" : "gap-1"}`}>
              {removing !== exam.id && (
                <>
                  <button
                    type="button"
                    className={rowAction}
                    disabled={disabled || busy}
                    onClick={() => onReview(exam.id)}
                  >
                    {t("exam.review")}
                  </button>
                  <button
                    type="button"
                    className={rowAction}
                    disabled={busy}
                    onClick={() => edit(exam)}
                  >
                    {t("exam.edit")}
                  </button>
                </>
              )}
              <button
                type="button"
                className={rowAction}
                disabled={busy}
                onClick={() => setRemoving(removing === exam.id ? null : exam.id)}
              >
                {t(removing === exam.id ? "exam.cancel" : "exam.remove")}
              </button>
              {removing === exam.id && (
                <button
                  type="button"
                  className="rounded-radius-md bg-error-600 px-2 py-1 font-medium text-white transition-colors hover:bg-error-700 disabled:opacity-50"
                  disabled={busy}
                  onClick={() => void save(
                    () => fetch(`/api/quiz/exams/${exam.id}`, { method: "DELETE" }),
                    form?.id === exam.id,
                  )}
                >
                  {t("exam.confirm_remove")}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {form && (
        <form
          className="mt-3 grid gap-3 border-t border-border-subtle pt-3 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save(async () => fetch(form.id ? `/api/quiz/exams/${form.id}` : "/api/quiz/exams", {
              method: form.id ? "PUT" : "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                name: form.name,
                exam_at: new Date(form.date).toISOString(),
                canvas_course_id: form.course || null,
                study_map_id: form.map || null,
                note_ids: form.notes,
              }),
            }), true);
          }}
        >
          <label className={label}>
            {t("exam.name")}
            <input
              className={field}
              required
              maxLength={160}
              value={form.name}
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>
          <label className={label}>
            {t("exam.date")}
            <input
              className={field}
              type="datetime-local"
              required
              value={form.date}
              onChange={(e) => update({ date: e.target.value })}
            />
          </label>
          <label className={label}>
            {t("exam.course")}
            <select
              className={field}
              value={form.course}
              onChange={(e) => update({ course: e.target.value })}
            >
              <option value="">{t("exam.all_courses")}</option>
              {courses.map((c) => (
                <option key={c.courseId} value={c.courseId}>
                  {c.courseName}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            {t("exam.map")}
            <select
              className={field}
              value={form.map}
              onChange={(e) => update({ map: e.target.value })}
            >
              <option value="">{t("exam.no_map")}</option>
              {maps.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="grid gap-2 sm:col-span-2 lg:col-span-4">
            <legend className="sr-only">{t("exam.notes")}</legend>
            <label className="flex items-center gap-2 text-sm text-text-secondary">
              <input
                type="checkbox"
                checked={form.notes !== null}
                onChange={(e) => update({ notes: e.target.checked ? [] : null })}
              />
              {t("exam.limit_notes")}
            </label>
            {form.notes && (
              <>
                <label className={label}>
                  {t("exam.search_notes")}
                  <input
                    className={field}
                    value={noteQuery}
                    onChange={(e) => setNoteQuery(e.target.value)}
                  />
                </label>
                <p className="text-xs text-text-secondary">
                  {t("exam.selected", { count: form.notes.length })}
                </p>
                <div className="max-h-36 overflow-y-auto space-y-2">
                  {noteOptions.map((note) => (
                    <label
                      key={note.id}
                      className="flex gap-2 text-sm text-text"
                    >
                      <input
                        type="checkbox"
                        checked={form.notes?.includes(note.id)}
                        onChange={() => toggleNote(note.id)}
                      />
                      {note.title}
                    </label>
                  ))}
                </div>
              </>
            )}
          </fieldset>
          <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2 lg:col-span-4">
            <p className="text-xs text-text-tertiary">{t("exam.scope_hint")}</p>
            <div className="ml-auto flex gap-2">
              <button
                type="button"
                className="min-h-11 rounded-radius-md px-3 text-sm text-text-secondary transition-colors hover:bg-subtle hover:text-text sm:min-h-8"
                onClick={() => setForm(null)}
              >
                {t("exam.cancel")}
              </button>
              <button
                className="min-h-11 rounded-radius-md bg-action px-3 text-sm font-semibold text-on-action transition-colors hover:bg-action-hover disabled:opacity-50 sm:min-h-8"
                disabled={busy}
              >
                {t(form.id ? "exam.save" : "exam.add")}
              </button>
            </div>
          </div>
        </form>
      )}
    </section>
  );
}
