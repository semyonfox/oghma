"use client";

import { useState } from "react";
import { CalculatorIcon, ChevronRightIcon, XMarkIcon } from "@heroicons/react/24/outline";
import {
  countsTowardsGrade,
  eligibleAssignments,
  estimateGrade,
  estimateRestriction,
  groupPoints,
  targetMark,
  type CourseSummary,
  type Gradebook,
} from "@/lib/canvas-mcp/src/tools/gradebook";
import type { StudentAssignment } from "@/lib/canvas-mcp/src/tools/coursework";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { formatScore, WorkStatus } from "./coursework-labels";

function percent(value: number, locale: string) {
  return (value / 100).toLocaleString(locale, { style: "percent", maximumFractionDigits: 2 });
}

function CanvasGrade({ course }: { course: CourseSummary }) {
  const { t, activeLocale } = useI18n();
  if (course.hidden) return <span className="text-sm text-text-secondary">{t("Hidden by course")}</span>;
  return (
    <span className="tabular-nums">
      {course.score != null
        ? percent(course.score, activeLocale)
        : (course.grade ?? <span className="text-sm text-text-secondary">{t("No grade yet")}</span>)}
      {course.grade && course.score != null && (
        <span className="ms-2 text-sm text-text-secondary">{course.grade}</span>
      )}
    </span>
  );
}

export function CourseGrades({
  courses,
  onSelect,
}: {
  courses: CourseSummary[];
  onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  return (
    <section>
      <div className="flex items-center justify-between gap-3 border-b border-border px-1 pb-3 text-sm text-text-secondary">
        <h2>{t("Course")}</h2>
        <span className="me-7">{t("Canvas grade")}</span>
      </div>
      <ul className="divide-y divide-border-subtle">
        {courses.map((course) => (
          <li key={course.id}>
            <button
              type="button"
              className="group -mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-radius-md px-3 py-4 text-start hover:bg-subtle"
              onClick={() => onSelect(course.id)}
            >
              <span className="min-w-0 flex-1">
                <span className="block font-medium leading-snug [overflow-wrap:anywhere] group-hover:text-accent">
                  {course.name}
                </span>
                <span className="mt-1 block text-xs text-text-secondary">
                  {[course.code, course.period].filter(Boolean).join(" · ")}
                </span>
              </span>
              <span className="max-w-[42%] text-end text-lg font-medium">
                <CanvasGrade course={course} />
              </span>
              <ChevronRightIcon
                className="size-4 shrink-0 text-text-tertiary rtl:rotate-180"
                aria-hidden="true"
              />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const input =
  "min-h-11 min-w-0 rounded-radius-md border border-border bg-background px-2.5 text-base text-text focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 md:text-sm";

export function GradeBreakdown({
  book,
  open,
  now,
}: {
  book: Gradebook;
  open: (item: StudentAssignment) => void;
  now: number;
}) {
  const { course, groups } = book;
  const { t, activeLocale } = useI18n();
  const [showPlan, setPlanning] = useState(false);
  const [entries, setEntries] = useState<Record<string, string>>({});
  const [target, setTarget] = useState("70");
  const [choice, setChoice] = useState("");
  const reason = estimateRestriction(book);
  const planning = showPlan && !reason;
  const explanations = {
    hidden: t("This course hides grade totals."),
    drops: t("Canvas drops marks in this course. Check Canvas for the total."),
    periods: t("This course uses grading periods. Check Canvas for the total."),
    weights: t("Canvas has not provided the weighting rules."),
    unavailable: t("No numeric total is available from Canvas."),
    mismatch: t("The visible marks do not explain the Canvas total, so estimates are off."),
  };
  const eligible = eligibleAssignments(book);
  const ungraded = eligible.find((item) => item.submission?.score == null);
  const selected = eligible.find((a) => a.id === choice) ?? ungraded ?? eligible[0];
  const remaining = choice === "remaining" && !!ungraded;
  const scores: Record<string, number> = {};
  const invalid = new Set<string>();
  const eligibleIds = new Set<string>();
  for (const item of eligible) {
    eligibleIds.add(item.id);
    const value = entries[item.id];
    if (!value) continue;
    const points = Number(value);
    if (!Number.isFinite(points) || points < 0 || points > (item.points_possible ?? 0)) invalid.add(item.id);
    else scores[item.id] = points;
  }
  const estimate = !invalid.size && planning ? estimateGrade(book, scores) : null;
  function targetMessage() {
    if (invalid.size) return t("Enter a mark between zero and the points available.");
    const goal = Number(target);
    if (!target || !Number.isFinite(goal) || goal < 0 || goal > 100)
      return t("Enter a target between 0 and 100.");
    const result = targetMark(book, scores, remaining ? null : selected.id, goal);
    if (!result) return t("No ungraded work left to estimate.");
    if (!result.reachable) {
      const grade = percent(result.best, activeLocale);
      return remaining
        ? t("Full marks on all remaining work would give you {grade}.", { grade })
        : t("Full marks on this assignment would give you {grade}.", { grade });
    }
    if ("needed_percent_on_remaining" in result) {
      return t("Aim for {mark} on each remaining assignment to reach {target}%.", {
        mark: percent(result.needed_percent_on_remaining, activeLocale),
        target,
      });
    }
    return t("You need {points} out of {total} on {name} to reach {target}%.", {
      points: result.points,
      total: selected.points_possible,
      name: selected.name,
      target,
    });
  }

  return (
    <section>
      <div
        className={`border border-border bg-surface px-4 sm:px-5 ${
          planning ? "sticky top-0 z-10 rounded-t-radius-lg py-3" : "rounded-radius-lg py-4"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4">
          <div
            className={
              planning
                ? "flex min-w-0 flex-1 items-start gap-x-4 [overflow-wrap:anywhere] sm:gap-x-8"
                : "min-w-0 [overflow-wrap:anywhere]"
            }
          >
            <div>
              <p className="text-xs font-medium text-text-secondary">
                {t("Canvas grade")}
                {course.period && ` · ${course.period}`}
              </p>
              <p className="mt-1 text-2xl font-semibold tracking-tight">
                <CanvasGrade course={course} />
              </p>
            </div>
            {planning && (
              <div aria-live="polite">
                <p className="text-xs font-medium text-text-secondary">{t("What-if grade")}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-accent">
                  {estimate == null ? "–" : percent(estimate, activeLocale)}
                </p>
              </div>
            )}
          </div>
          {!reason && !!eligible.length && (
            <button
              type="button"
              aria-expanded={planning}
              className="inline-flex min-h-11 items-center gap-2 rounded-radius-md border border-border bg-surface-elevated px-3 text-sm font-medium hover:bg-subtle"
              onClick={() => setPlanning(!planning)}
            >
              {planning ? (
                <>
                  <XMarkIcon className="size-5 sm:hidden" aria-hidden="true" />
                  <span className="max-sm:sr-only">{t("Hide what-if scores")}</span>
                </>
              ) : (
                <>
                  <CalculatorIcon className="size-4" aria-hidden="true" />
                  {t("Try what-if scores")}
                </>
              )}
            </button>
          )}
        </div>
        {reason && <p className="mt-2 text-sm leading-relaxed text-text-secondary">{explanations[reason]}</p>}
      </div>
      {planning && selected && (
        <div className="space-y-3 rounded-b-radius-lg border border-t-0 border-border bg-surface p-4 text-sm sm:px-5">
          <p className="text-text-secondary">
            {t("Enter marks below to model your grade. Canvas stays unchanged.")}
          </p>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_auto]">
            <label className="col-span-2 min-w-0 space-y-1.5 sm:col-span-1">
              <span className="block font-medium">{t("Target assignment")}</span>
              <select
                className={`${input} w-full truncate`}
                value={remaining ? "remaining" : selected.id}
                onChange={(event) => setChoice(event.target.value)}
              >
                {ungraded && <option value="remaining">{t("All remaining work")}</option>}
                {eligible.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 space-y-1.5">
              <span className="block font-medium">{t("Target %")}</span>
              <input
                type="number"
                min={0}
                max={100}
                step="any"
                inputMode="decimal"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                className={`${input} w-full tabular-nums`}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setEntries({});
                setChoice("");
                setTarget("70");
              }}
              className="min-h-11 min-w-14 px-2 text-sm font-medium text-text-secondary hover:underline"
            >
              {t("Reset")}
            </button>
          </div>
          <p aria-live="polite" className="font-medium leading-relaxed text-text">
            {targetMessage()}
          </p>
          <p className="text-xs leading-relaxed text-text-secondary">
            {remaining
              ? t("Applies the same percentage to ungraded work. Your what-if marks stay in place.")
              : t(
                  "The target uses your other what-if marks and rounds up to whole points. Blank, ungraded work is excluded.",
                )}
          </p>
        </div>
      )}
      {!groups.some((group) => group.assignments.length) && (
        <p className="py-5 text-sm text-text-secondary">{t("No assignments found")}</p>
      )}
      {groups
        .filter((group) => group.assignments.length)
        .map((group) => {
          const points = groupPoints(group, planning ? scores : {});
          return (
            <section key={group.id} className="mt-6">
              <div className="flex flex-wrap items-baseline justify-between gap-1 border-b border-border pb-2">
                <h3 className="text-base font-semibold">
                  {group.name}
                  {course.weighted && group.group_weight != null && (
                    <span className="ms-2 text-sm font-normal text-text-secondary">
                      {percent(group.group_weight, activeLocale)}
                    </span>
                  )}
                </h3>
                {!reason && !!points?.possible && !invalid.size && (
                  <span className="text-sm tabular-nums text-text-secondary">
                    {points.dropped > 0 && `${t("Dropped marks")} ${points.dropped} · `}
                    {planning && `${t("Estimate")} · `}
                    {formatScore(+points.earned.toFixed(2), +points.possible.toFixed(2))} ·{" "}
                    {percent((100 * points.earned) / points.possible, activeLocale)}
                  </span>
                )}
              </div>
              <ul className="divide-y divide-border-subtle">
                {group.assignments.map((item) => {
                  const canEstimate = planning && eligibleIds.has(item.id);
                  const mark = item.submission;
                  return (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center gap-x-3 py-1 sm:gap-x-5 *:scroll-mt-28"
                    >
                      <button
                        type="button"
                        onClick={() => open(item)}
                        aria-haspopup="dialog"
                        className="group flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-radius-md py-2 text-start"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium leading-snug [overflow-wrap:anywhere] group-hover:text-accent group-hover:underline">
                            {item.name}
                          </span>
                          <span className="mt-1 flex flex-wrap gap-2 text-xs text-text-secondary">
                            <WorkStatus item={item} now={now} />
                            {(!countsTowardsGrade(item) || (course.weighted && group.group_weight === 0)) &&
                              t("Excluded")}
                            {mark?.grade_matches_current_submission === false &&
                              mark.score != null &&
                              t("Earlier attempt")}
                          </span>
                        </span>
                        <span className="shrink-0 text-end text-sm font-medium tabular-nums">
                          {formatScore(mark?.score, item.points_possible, mark?.grade)}
                          {mark?.score == null &&
                            !mark?.grade &&
                            item.points_possible != null &&
                            ` / ${item.points_possible}`}
                        </span>
                        {!canEstimate && (
                          <ChevronRightIcon
                            className="size-4 shrink-0 text-text-tertiary rtl:rotate-180"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                      {canEstimate && (
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          max={item.points_possible ?? 0}
                          step="any"
                          aria-label={t("What-if mark for {name}", { name: item.name })}
                          aria-invalid={invalid.has(item.id)}
                          className={`${input} w-[4.75rem] text-end tabular-nums aria-invalid:border-error-500 sm:w-24`}
                          value={entries[item.id] ?? ""}
                          placeholder={mark?.score == null ? "–" : String(mark.score)}
                          onChange={(event) => setEntries({ ...entries, [item.id]: event.target.value })}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
    </section>
  );
}
