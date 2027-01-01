"use client";

import { useState } from "react";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { splitModuleCode } from "@/lib/notes/module-code";
import type { QuizDashboardCourse, QuizDashboardSummary } from "@/lib/quiz/types";
import AnkiExportButton from "./anki-export-button";

type CourseStats = Pick<QuizDashboardCourse, "courseName" | "totalCards" | "dueCount" | "mastery"> & {
  courseId?: string;
};

function CourseButton({
  course: { courseId, courseName, totalCards, dueCount, mastery },
  isLoading,
  disabled,
  isArchived,
  onClick,
}: {
  course: CourseStats;
  isLoading: boolean;
  disabled: boolean;
  isArchived?: boolean;
  onClick: () => void;
}) {
  const { t } = useI18n();
  const hasCards = totalCards > 0;
  const nothingDue = hasCards && dueCount === 0;
  const { code, title } = splitModuleCode(courseName);

  return (
    <div className="flex items-center border-b border-border-subtle pr-2 last:border-b-0 sm:pr-3">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled || nothingDue}
        className={`group flex min-h-11 min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:hover:bg-transparent sm:gap-4 sm:px-5 ${disabled || nothingDue ? "opacity-60" : ""}`}
      >
        <span className="hidden w-16 shrink-0 truncate font-mono text-xs text-text-tertiary sm:block">
          {code ?? ""}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={`truncate text-sm ${isArchived ? "text-text-secondary" : "font-medium text-text"}`}
            >
              {title}
            </span>
            {isArchived && (
              <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-text-tertiary">
                {t("Archived")}
              </span>
            )}
          </span>
          {code && (
            <span className="mt-0.5 block font-mono text-xs text-text-tertiary sm:hidden">
              {code}
            </span>
          )}
        </span>
        {hasCards ? (
          <span className="hidden w-40 shrink-0 items-center gap-2 md:flex">
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-subtle-hover">
              <span
                className={`block h-full rounded-full ${isArchived ? "bg-border-strong" : "bg-success-600"}`}
                style={{ width: `${mastery}%` }}
              />
            </span>
            <span className="w-9 text-right font-mono text-xs text-text-tertiary">
              {mastery}%
            </span>
          </span>
        ) : (
          <span className="hidden w-40 shrink-0 md:block" />
        )}
        <span className="flex shrink-0 items-center gap-2 text-xs sm:w-44">
          {isLoading ? (
            <span className="h-4 w-4 delayed-spin rounded-full border-2 border-text-tertiary border-t-transparent" />
          ) : hasCards ? (
            <>
              {nothingDue ? (
                <span className="text-text-tertiary">
                  {t("quiz.courses.all_scheduled")}
                </span>
              ) : (
                <span className="rounded-full bg-accent-soft px-2 py-0.5 font-medium text-accent-soft-text">
                  {t("quiz.courses.due_count", { count: dueCount })}
                </span>
              )}
              <span className="hidden font-mono text-text-tertiary sm:inline">
                {t("quiz.courses.total_count", { count: totalCards })}
              </span>
            </>
          ) : (
            <span className="font-medium text-accent group-hover:text-accent-hover">
              {t("quiz.courses.generate_prompt")}
            </span>
          )}
        </span>
        <span
          aria-hidden="true"
          className="hidden shrink-0 rounded-radius-md border border-border px-3 py-1 text-xs font-medium text-text transition-colors group-hover:bg-subtle-hover sm:inline"
        >
          {t("Review")}
        </span>
        <span aria-hidden="true" className="shrink-0 text-text-tertiary sm:hidden">
          →
        </span>
      </button>
      <div className="w-11 shrink-0">
        {courseId && hasCards && <AnkiExportButton scope={{ courseId }} iconOnly />}
      </div>
    </div>
  );
}

export default function CourseList({
  courses,
  summary,
  onSelectCourse,
  loadingCourseId,
  showArchived,
  onToggleArchived,
  onOpenManager,
}: {
  courses: QuizDashboardCourse[];
  summary: QuizDashboardSummary;
  onSelectCourse: (courseId: string | null) => void;
  loadingCourseId: string | null;
  showArchived: boolean;
  onToggleArchived: () => void;
  onOpenManager: () => void;
}) {
  const { t } = useI18n();
  const [searchQuery, setSearchQuery] = useState("");
  const matching = courses.filter((course) =>
    course.courseName.toLowerCase().includes(searchQuery.toLowerCase()),
  );
  const active = matching.filter((course) => course.isActive);
  const archived = showArchived ? matching.filter((course) => !course.isActive) : [];
  const hasCards = summary.totalCards > 0;

  const courseButton = (course: QuizDashboardCourse) => (
    <CourseButton
      key={course.courseId}
      course={course}
      isLoading={loadingCourseId === course.courseId}
      disabled={!!loadingCourseId || !course.isActive}
      isArchived={!course.isActive}
      onClick={() => onSelectCourse(course.courseId)}
    />
  );

  return (
    <div className="overflow-hidden rounded-radius-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3 sm:px-5">
        <div className="flex items-center gap-4">
          <h2 className="text-sm font-semibold text-text">{t("Courses")}</h2>
          {courses.some((course) => !course.isActive) && (
            <label className="flex cursor-pointer items-center gap-2 max-lg:min-h-11">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={onToggleArchived}
                className="rounded border-border-strong accent-accent focus:ring-accent/50"
              />
              <span className="text-sm text-text-secondary">
                {t("quiz.courses.show_archived")}
              </span>
            </label>
          )}
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label={t("Search topics")}
            placeholder={t("quiz.courses.search_placeholder")}
            className="min-w-0 flex-1 rounded-radius-md border border-border bg-input px-3 py-1.5 text-sm max-lg:min-h-11 text-text placeholder:text-text-tertiary focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/50 sm:w-56 sm:flex-none"
          />
          <button
            type="button"
            onClick={onOpenManager}
            className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs max-lg:min-h-11 font-medium text-text transition-colors hover:bg-subtle"
          >
            {t("Manage")}
          </button>
        </div>
      </div>

      <div className="flex flex-col">
        <div
          aria-hidden="true"
          className="hidden items-center gap-4 border-b border-border-subtle px-5 py-2 text-xs text-text-tertiary md:flex"
        >
          <span className="w-16 shrink-0">{t("Code")}</span>
          <span className="flex-1">{t("Course")}</span>
          <span className="w-40 shrink-0">{t("Mastery")}</span>
          <span className="w-44 shrink-0">{t("Due · total")}</span>
          <span className="w-[106px] shrink-0" />
        </div>
        {/* "All My Notes" synthetic entry — always visible regardless of search */}
        {hasCards && (
          <CourseButton
            course={{ ...summary, courseName: t("quiz.courses.all_notes") }}
            isLoading={loadingCourseId === "all"}
            disabled={!!loadingCourseId}
            onClick={() => onSelectCourse(null)}
          />
        )}

        {active.map(courseButton)}

        {archived.length > 0 && (
          <>
            <div className="border-b border-border-subtle px-4 pb-2 pt-4 sm:px-5">
              <span className="text-xs uppercase tracking-wider text-text-tertiary">
                {t("quiz.courses.archived")}
              </span>
            </div>
            {archived.map(courseButton)}
          </>
        )}

        {active.length + archived.length === 0 && (!hasCards || searchQuery) && (
          <div className={`text-text-tertiary text-sm text-center ${hasCards ? "py-4" : "py-8"}`}>
            {t(!hasCards && courses.length === 0
              ? "quiz.courses.no_content"
              : "quiz.courses.no_matches")}
          </div>
        )}
      </div>
    </div>
  );
}
