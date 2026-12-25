"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Dialog,
  DialogBackdrop,
  DialogPanel,
  DialogTitle,
} from "@headlessui/react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import { z } from "zod";
import useSwipeDismiss from "@/components/navigation/use-swipe-dismiss";
import {
  errorNoticeClass,
  ghostBtnClass,
  saveBtnClass,
  secondaryBtnClass,
  warningNoticeClass,
} from "@/components/settings/settings-utils";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useAssignmentStore from "@/lib/notes/state/assignments";
import useCalendarStore from "@/lib/notes/state/calendar";
import { browserTimeZone } from "@/lib/quiz/time-zone";
import { dateLocale } from "@/lib/i18n/date-locale";

const blockLengths = [30, 60, 90, 120] as const;
const taskSchema = z.object({
  assignmentId: z.string().min(1),
  title: z.string(),
  dueAt: z.iso.datetime({ offset: true }),
  // plans saved before exams were planned do not have it
  exam: z.boolean().default(false),
});
const planSchema = z.object({
  enabled: z.boolean(),
  timezone: z.string(),
  studyStart: z.iso.time({ precision: -1 }),
  studyEnd: z.iso.time({ precision: -1 }),
  days: z.array(z.int().min(0).max(6)),
  blockMinutes: z.literal(blockLengths),
  dailyMinutes: z.int().min(30).max(720),
  hasBusyCalendar: z.boolean(),
  busyError: z.boolean(),
  plannedAt: z.iso.datetime({ offset: true }).nullable(),
  shortfalls: z.array(taskSchema.extend({ missingMinutes: z.number().positive() })),
  needsEstimate: z.array(taskSchema),
});

type Plan = z.infer<typeof planSchema>;
type Estimate = { id: string; hours: number; exam: boolean };

async function requestPlan(init: RequestInit) {
  const response = await fetch("/api/study-plan", init);
  if (!response.ok) throw new Error();
  return planSchema.parse(await response.json());
}

const inputClass =
  "min-h-11 w-full min-w-0 rounded-radius-md border border-border-subtle bg-surface px-2.5 py-2 text-base text-text-secondary focus:border-accent/50 focus:outline-none focus:ring-1 focus:ring-accent/50 dark:[color-scheme:dark] lg:text-sm";
const labelClass = "mb-1 block text-xs uppercase tracking-wider text-text-tertiary";

interface StudyPlanDialogProps {
  onClose: () => void;
  onRefresh: () => void;
}

export default function StudyPlanDialog({ onClose, onRefresh }: StudyPlanDialogProps) {
  const { activeLocale, t } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [linkAction, setLinkAction] = useState<"keep" | "replace" | "remove">("keep");
  const [pending, setPending] = useState<"save" | "replan" | Estimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "edited" | "saved">("idle");
  const results = useRef<HTMLDivElement>(null);
  const assignments = useAssignmentStore((state) => state.assignments);
  const updateAssignment = useAssignmentStore((state) => state.updateAssignment);
  const exams = useCalendarStore((state) => state.exams);
  const fetchExams = useCalendarStore((state) => state.fetchExams);
  const saveExam = useCalendarStore((state) => state.saveExam);
  const loadError = t("Couldn’t load your study plan.");
  const busy = pending !== null;
  const close = () => {
    if (!busy) onClose();
  };
  const swipe = useSwipeDismiss({ open: true, onClose: close });

  useEffect(() => {
    if (plan) return;
    const controller = new AbortController();
    requestPlan({ signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        if (!data.plannedAt && !data.hasBusyCalendar && !data.enabled) {
          data.timezone = browserTimeZone();
        }
        setError(null);
        setPlan(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(loadError);
      });
    return () => controller.abort();
  }, [attempt, loadError, plan]);

  useEffect(() => {
    void fetchExams();
  }, [fetchExams]);

  const timezone = plan?.timezone || browserTimeZone();
  const edited = status === "edited" || linkAction !== "keep";

  async function saveEstimate({ id, hours, exam }: Estimate) {
    if (!exam) return updateAssignment(id, { estimated_hours: hours }, { replan: false });
    const saved = exams.find((item) => item.id === id);
    if (!saved) return false;
    const { name, exam_at, canvas_course_id, study_map_id, note_ids } = saved;
    return saveExam(
      { name, exam_at, canvas_course_id, study_map_id, note_ids, estimated_hours: hours },
      id,
      { replan: false },
    );
  }

  async function submit(init: RequestInit, estimate?: Estimate) {
    setPending(estimate ?? (init.method === "PUT" ? "save" : "replan"));
    setError(null);
    const run = async () => {
      if (estimate) {
        if (!(await saveEstimate(estimate))) {
          setError(t("This change could not be saved. Try again."));
          return;
        }
      }
      const updated = await requestPlan(init);
      setPlan(updated);
      if (init.method === "PUT") setLinkAction("keep");
      setStatus("saved");
      onRefresh();
    };
    await run()
      .catch(() => {
        setError(estimate
          ? t("Estimate saved. Couldn’t update your study plan.")
          : t("Couldn’t update your study plan. Try again."));
      })
      .finally(() => {
        setPending(null);
        requestAnimationFrame(() => results.current?.focus());
      });
  }

  function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const studyStart = String(form.get("studyStart"));
    const studyEnd = String(form.get("studyEnd"));
    const days = form.getAll("days").map(Number);
    if (studyEnd <= studyStart) {
      setError(t("End time must be after start time"));
      return;
    }
    if (!days.length) {
      setError(t("Choose at least one study day."));
      return;
    }
    const link = String(form.get("busyCalendarUrl") ?? "").trim();
    void submit({
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enabled: form.has("enabled"),
        timezone,
        studyStart,
        studyEnd,
        days,
        blockMinutes: Number(form.get("blockMinutes")),
        dailyMinutes: Number(form.get("dailyMinutes")),
        busyCalendarUrl: linkAction === "remove" ? null : link || undefined,
      }),
    });
  }

  const shortDay = new Intl.DateTimeFormat(dateLocale(activeLocale), { weekday: "short" });
  const fullDay = new Intl.DateTimeFormat(dateLocale(activeLocale), { weekday: "long" });
  const estimates = new Map([...assignments, ...exams].map((item) => [item.id, item.estimated_hours]));

  function estimateRow(task: z.infer<typeof taskSchema> & { missingMinutes?: number }) {
    const { assignmentId, title, dueAt, exam, missingMinutes } = task;
    const titleId = `study-plan-task-${assignmentId}`;
    const due = new Date(dueAt).toLocaleDateString(dateLocale(activeLocale), {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    return (
      <form
        key={assignmentId}
        aria-label={title}
        className="flex flex-wrap items-end gap-2 py-2"
        onSubmit={(event) => {
          event.preventDefault();
          const hours = Number(new FormData(event.currentTarget).get("hours"));
          void submit({ method: "POST" }, { id: assignmentId, hours, exam });
        }}
      >
        <div className="min-w-0 flex-1 basis-24 self-center">
          <p id={titleId} className="wrap-anywhere text-sm text-text">{title}</p>
          <p className="text-xs text-text-tertiary">
            {exam ? t("Exam") : t("Due")} <time dateTime={dueAt}>{due}</time>
          </p>
          {missingMinutes !== undefined && (
            <p className="text-xs text-warning-700 dark:text-warning-400">
              {t("{hours}h short", {
                hours: (Math.ceil(missingMinutes / 6) / 10).toLocaleString(activeLocale),
              })}
            </p>
          )}
        </div>
        <label className="w-24 wrap-anywhere">
          <span className={labelClass}>{t("Estimated hours")}</span>
          <input
            name="hours"
            aria-describedby={titleId}
            type="number"
            min="0.01"
            step="any"
            inputMode="decimal"
            required
            disabled={busy || edited}
            defaultValue={estimates.get(assignmentId) ?? ""}
            className={inputClass}
          />
        </label>
        <button type="submit" aria-describedby={titleId} className={secondaryBtnClass} disabled={busy || edited}>
          {typeof pending === "object" && pending?.id === assignmentId ? t("Saving...") : t("Save")}
        </button>
      </form>
    );
  }

  return (
    <Dialog open onClose={close} className="relative z-[70]">
      <DialogBackdrop className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" />
      <div className="fixed inset-0 flex items-end justify-center sm:items-center sm:p-4">
        <DialogPanel {...swipe} className="flex max-h-[calc(100dvh-0.5rem)] w-full flex-col overflow-hidden rounded-t-radius-lg border border-border-subtle bg-surface-overlay shadow-xl sm:max-w-lg sm:rounded-radius-lg">
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-border-subtle px-4">
            <DialogTitle className="truncate text-sm font-medium text-text-secondary">
              {t("Plan study time")}
            </DialogTitle>
            <button
              type="button"
              onClick={close}
              disabled={busy}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-radius-md text-text-tertiary hover:bg-subtle hover:text-text-secondary disabled:opacity-50"
              aria-label={t("Close")}
            >
              <XMarkIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <div
            className="obsidian-scrollbar min-h-0 space-y-3 overflow-y-auto p-4 max-lg:[&_button]:min-h-11"
            style={{ paddingBottom: "max(1rem, var(--safe-bottom))" }}
          >
            {!plan && !error && <p role="status" className="text-sm text-text-tertiary">{t("Loading...")}</p>}
            {plan && (
              <form
                onSubmit={saveSettings}
                onChange={(event) => {
                  setError(null);
                  if (linkAction === "replace" && event.target instanceof HTMLInputElement && event.target.type === "url") return;
                  setStatus("edited");
                }}
              >
                <fieldset disabled={busy} className="min-w-0 space-y-3 disabled:opacity-60">
                  <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-text">
                    <input type="checkbox" name="enabled" defaultChecked={plan.enabled} className="size-4 shrink-0 accent-accent" />
                    {t("Schedule study blocks automatically")}
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="min-w-0">
                      <span className={labelClass}>{t("Start")}</span>
                      <input type="time" name="studyStart" required defaultValue={plan.studyStart} className={inputClass} />
                    </label>
                    <label className="min-w-0">
                      <span className={labelClass}>{t("End")}</span>
                      <input type="time" name="studyEnd" required defaultValue={plan.studyEnd} className={inputClass} />
                    </label>
                  </div>
                  <p className="text-xs text-text-tertiary">{t("Timezone")} {timezone}</p>
                  <fieldset>
                    <legend className={labelClass}>{t("Study days")}</legend>
                    <div className="grid grid-cols-4 gap-1 min-[370px]:grid-cols-7 rtl:max-sm:grid-cols-4">
                      {[1, 2, 3, 4, 5, 6, 0].map((day) => {
                        const date = new Date(2024, 0, 7 + day);
                        return (
                          <label key={day} className="cursor-pointer">
                            <input
                              type="checkbox"
                              className="peer sr-only"
                              name="days"
                              value={day}
                              defaultChecked={plan.days.includes(day)}
                              aria-label={fullDay.format(date)}
                            />
                            <span className="flex min-h-11 items-center justify-center rounded-radius-md border border-border px-1 text-xs font-medium text-text-secondary hover:bg-subtle peer-checked:border-action peer-checked:bg-action peer-checked:text-on-action peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                              {shortDay.format(date)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                  <div className="grid grid-cols-2 items-end gap-3">
                    <label className="min-w-0">
                      <span className={labelClass}>{t("Block length")}</span>
                      <select name="blockMinutes" defaultValue={plan.blockMinutes} className={inputClass}>
                        {blockLengths.map((minutes) => (
                          <option key={minutes} value={minutes}>{t("{count}m", { count: minutes })}</option>
                        ))}
                      </select>
                    </label>
                    <label className="min-w-0">
                      <span className={labelClass}>{t("Daily limit (minutes)")}</span>
                      <input
                        type="number"
                        name="dailyMinutes"
                        min="30"
                        max="720"
                        required
                        defaultValue={plan.dailyMinutes}
                        className={inputClass}
                      />
                    </label>
                  </div>
                  {plan.hasBusyCalendar && linkAction === "keep" ? (
                    <div className="flex flex-wrap items-center gap-1">
                      <p className="flex-1 basis-32 text-sm text-text-secondary">{t("Private calendar connected")}</p>
                      <div className="flex gap-1">
                        <button type="button" className={secondaryBtnClass} onClick={() => setLinkAction("replace")}>
                          {t("Replace")}
                        </button>
                        <button type="button" className={ghostBtnClass} onClick={() => setLinkAction("remove")}>
                          {t("Remove")}
                        </button>
                      </div>
                    </div>
                  ) : linkAction === "remove" ? (
                    <div className="flex items-center justify-between gap-2 text-sm text-text-secondary">
                      {t("Your calendar will be disconnected when you save.")}
                      <button type="button" className={ghostBtnClass} onClick={() => setLinkAction("keep")}>
                        {t("Undo")}
                      </button>
                    </div>
                  ) : (
                    <div>
                      <label>
                        <span className={labelClass}>{t("Private calendar link")}</span>
                        <input
                          type="url"
                          name="busyCalendarUrl"
                          autoComplete="off"
                          spellCheck={false}
                          required={linkAction === "replace"}
                          className={inputClass}
                        />
                      </label>
                      <p className="mt-1 text-xs leading-normal text-text-tertiary">
                        {t("In Google Calendar settings, copy “Secret address in iCal format” under “Integrate calendar” (stored encrypted for read-only access).")}
                      </p>
                      {linkAction === "replace" && (
                        <button type="button" className={ghostBtnClass} onClick={() => setLinkAction("keep")}>
                          {t("Cancel")}
                        </button>
                      )}
                    </div>
                  )}
                  <div className="flex gap-2">
                    {plan.enabled && !edited && (
                      <button type="button" className={secondaryBtnClass} onClick={() => void submit({ method: "POST" })}>
                        {pending === "replan" ? t("Planning...") : t("Replan")}
                      </button>
                    )}
                    <button type="submit" className={`${saveBtnClass} flex-1`}>
                      {pending === "save" ? t("Saving...") : t("Save changes")}
                    </button>
                  </div>
                </fieldset>
              </form>
            )}
            <div ref={results} tabIndex={-1} className="space-y-3 focus:outline-none">
              {error && <p role="alert" className={errorNoticeClass}>{error}</p>}
              {error && !plan && (
                <button type="button" className={secondaryBtnClass} onClick={() => {
                  setError(null);
                  setAttempt((value) => value + 1);
                }}>
                  {t("Try again")}
                </button>
              )}
              {plan?.busyError ? (
                <p role="alert" className={warningNoticeClass}>
                  {t("Couldn’t read your calendar. Your study plan hasn’t changed.")}
                </p>
              ) : status === "saved" && !edited && !busy && !error && (
                <p role="status" className="text-sm text-text-secondary">{t("Saved")}</p>
              )}
              {plan?.enabled && plan.shortfalls.length > 0 && (
                <section>
                  <h3 className="text-sm font-medium text-text">{t("Work that won’t fit")}</h3>
                  <div className="divide-y divide-border-subtle">{plan.shortfalls.map(estimateRow)}</div>
                </section>
              )}
              {plan?.enabled && plan.needsEstimate.length > 0 && (
                <section>
                  <h3 className="text-sm font-medium text-text">{t("Needs a time estimate")}</h3>
                  <div className="divide-y divide-border-subtle">{plan.needsEstimate.map(estimateRow)}</div>
                </section>
              )}
            </div>
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
