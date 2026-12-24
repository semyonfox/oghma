"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowPathIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import type { z } from "zod";
import PrimaryNavigation from "@/components/navigation/primary-navigation";
import MobileAppHeader from "@/components/navigation/mobile-app-header";
import MobileBottomNavigation from "@/components/navigation/mobile-bottom-navigation";
import CanvasTokenBanner from "@/components/canvas/canvas-token-banner";
import { useWorkspaceSession } from "@/components/providers/workspace-lifecycle-provider";
import type { CourseworkSelection } from "@/components/assignments/assignment-details";
import AssignmentDetails, { preloadAssignmentDetails } from "@/components/assignments/lazy-assignment-details";
import AssignmentDetailsTrigger from "@/components/assignments/assignment-details-trigger";
import CourseworkList from "@/components/assignments/coursework-list";
import { CourseGrades, GradeBreakdown } from "@/components/assignments/gradebook";
import { formatDate } from "@/components/assignments/coursework-labels";
import { courseworkOverview, courseDetails } from "@/lib/canvas/coursework";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { isRtlLocale } from "@/locales";
import useAssignmentStore, { type Assignment } from "@/lib/notes/state/assignments";
import useLayoutStore from "@/lib/notes/state/layout";

type Tab = "assignments" | "grades" | "feedback";

function useCanvasRead<T>(url: string | null, schema: z.ZodType<T>, version: number) {
  const [last, setLast] = useState<{
    url: string;
    version: number;
    data: T | null;
    error: number | null;
    at: number;
  } | null>(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    async function read(path: string) {
      try {
        const response = await fetch(path, { signal: controller.signal, cache: "no-store" });
        const data = response.ok ? schema.parse(await response.json()) : null;
        if (!controller.signal.aborted)
          setLast({ url: path, version, data, error: response.ok ? null : response.status, at: Date.now() });
      } catch {
        if (!controller.signal.aborted) setLast({ url: path, version, data: null, error: 0, at: Date.now() });
      }
    }
    void read(url);
    return () => controller.abort();
  }, [url, version, schema]);
  const result = last?.url === url ? last : null;
  return {
    data: result?.data ?? null,
    error: result?.error ?? null,
    at: result?.at ?? 0,
    pending: !!url && result?.version !== version,
  };
}

function SavedAssignments({ saved }: { saved: Assignment[] }) {
  const { t, activeLocale } = useI18n();
  if (!saved.length) return null;
  return (
    <section className="mt-8">
      <h2 className="mb-1 font-medium">{t("Saved in OghmaNotes")}</h2>
      <p className="mb-3 text-sm text-text-secondary">{t("These details may be out of date.")}</p>
      <ul className="divide-y divide-border-subtle">
        {saved.map((assignment) => (
          <li key={assignment.id}>
            <AssignmentDetailsTrigger
              assignment={assignment}
              className="flex w-full items-center justify-between gap-3 py-3 text-start hover:text-accent"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{assignment.title}</span>
                <span className="block truncate text-xs text-text-secondary">{assignment.course_name}</span>
              </span>
              <span className="text-xs tabular-nums text-text-secondary">
                {assignment.due_at ? formatDate(assignment.due_at, activeLocale) : t("No due date")}
              </span>
            </AssignmentDetailsTrigger>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Coursework({ userId }: { userId: string | null }) {
  const { t, activeLocale } = useI18n();
  const params = useSearchParams();
  const currentTab = params.get("tab");
  const tab: Tab = currentTab === "grades" || currentTab === "feedback" ? currentTab : "assignments";
  const courseId = params.get("course") ?? "";
  const completed = params.get("finished") === "1";
  const [version, setVersion] = useState(0);
  const [selection, setSelection] = useState<CourseworkSelection | null>(null);
  const saved = useAssignmentStore((state) => state.assignments).filter(
    (a) => a.source === "canvas" && a.user_id === userId,
  );
  const fetchAssignments = useAssignmentStore((state) => state.fetchAssignments);
  const setActiveNav = useLayoutStore((state) => state.setActiveNav);
  const overview = useCanvasRead(
    `/api/canvas/coursework?enrolment=${completed ? "completed" : "active"}`,
    courseworkOverview,
    version,
  );
  const data = overview.data;
  const courses = data?.courses ?? [];
  const selected = courses.find((course) => course.id === courseId);
  const details = useCanvasRead(
    data && selected
      ? `/api/canvas/coursework?${new URLSearchParams({ courseId: selected.id, domain: data.domain })}`
      : null,
    courseDetails,
    version,
  );
  const book = details.data;
  const loading = overview.pending || details.pending;
  const error = overview.error ?? details.error;
  const disconnected = error === 412 || error === 409;
  const now = book ? details.at : overview.at;
  const tabs = { assignments: t("Assignments"), grades: t("Grades"), feedback: t("Feedback") };
  const labels = {
    courses: t("Courses"),
    planner: t("Planner"),
    missing: t("Missing"),
  };

  useEffect(() => {
    setActiveNav("coursework");
  }, [setActiveNav]);
  useEffect(preloadAssignmentDetails, []);
  useEffect(() => {
    if ((!courseId && !completed && tab === "feedback") || overview.error != null) void fetchAssignments();
  }, [fetchAssignments, tab, courseId, completed, overview.error, version]);

  function navigate(nextTab: Tab, id = courseId, finished = completed) {
    const query = new URLSearchParams();
    if (nextTab !== "assignments") query.set("tab", nextTab);
    if (id) query.set("course", id);
    if (finished) query.set("finished", "1");
    window.history.pushState(null, "", `/coursework${query.size ? `?${query}` : ""}`);
  }
  const refresh = () => setVersion((value) => value + 1);
  const tabsList = ["assignments", "grades", "feedback"] as const;
  const refreshButton = (
    <button
      type="button"
      className="grid size-11 shrink-0 place-items-center rounded-radius-md border border-border bg-surface text-text-secondary hover:bg-subtle disabled:opacity-50 lg:size-10"
      aria-label={t("Refresh")}
      title={t("Refresh")}
      disabled={loading}
      onClick={refresh}
    >
      <ArrowPathIcon
        className={`size-[18px] ${loading ? "motion-safe:animate-spin" : ""}`}
        aria-hidden="true"
      />
    </button>
  );

  return (
    <div
      dir={isRtlLocale(activeLocale) ? "rtl" : "ltr"}
      className="flex h-app flex-col bg-app-page text-text"
    >
      <MobileAppHeader title={t("Coursework")} actions={refreshButton} />
      <div className="flex min-h-0 flex-1">
        <aside className="desktop-navigation-rail hidden w-64 shrink-0 border-e border-border lg:block">
          <PrimaryNavigation variant="sidebar">
            {!!courses.length && (
              <div className="min-h-0 overflow-y-auto border-t border-border-subtle pt-4">
                <h2 className="mb-2 px-2.5 text-xs font-medium text-text-tertiary">{t("Courses")}</h2>
                <button
                  type="button"
                  onClick={() => navigate(tab, "")}
                  aria-pressed={!selected}
                  className="min-h-9 w-full truncate rounded-radius-md px-2.5 text-start text-sm text-text-secondary hover:bg-subtle aria-pressed:bg-subtle-hover aria-pressed:font-medium aria-pressed:text-text"
                >
                  {t("All Courses")}
                </button>
                {courses.map((course) => (
                  <button
                    key={course.id}
                    type="button"
                    onClick={() => navigate(tab, course.id)}
                    aria-pressed={course.id === selected?.id}
                    title={course.name}
                    className="block min-h-9 w-full truncate rounded-radius-md px-2.5 text-start text-sm text-text-secondary hover:bg-subtle aria-pressed:bg-subtle-hover aria-pressed:font-medium aria-pressed:text-text"
                  >
                    {course.name}
                  </button>
                ))}
              </div>
            )}
          </PrimaryNavigation>
        </aside>
        <main className="mobile-dock-clearance min-w-0 flex-1 overflow-y-auto overscroll-contain scroll-pb-[var(--mobile-dock-space,0px)]">
          <CanvasTokenBanner />
          <div className="mx-auto max-w-[1080px] px-4 pb-10 pt-4 sm:px-7 lg:px-10 lg:pt-9">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="hidden min-w-0 flex-1 lg:block">
                <h1 className="font-serif text-3xl font-semibold tracking-tight">{t("Coursework")}</h1>
                {data && (
                  <p className="mt-1 text-xs tabular-nums text-text-tertiary">
                    {data.domain} ·{" "}
                    {t("Updated at {time}", {
                      time: new Date(now).toLocaleTimeString(activeLocale === "en" ? "en-IE" : activeLocale, {
                        hour: "2-digit",
                        minute: "2-digit",
                      }),
                    })}
                  </p>
                )}
              </div>
              <div className="flex w-full min-w-0 items-center gap-2 lg:w-auto">
                <select
                  aria-label={t("Choose a course")}
                  className="min-h-11 min-w-0 flex-1 truncate rounded-radius-md border border-border bg-surface px-2 text-base text-text sm:text-sm lg:hidden"
                  value={selected?.id ?? ""}
                  onChange={(event) =>
                    event.target.value === "switch"
                      ? navigate(completed ? "assignments" : "grades", "", !completed)
                      : navigate(tab, event.target.value)
                  }
                >
                  <option value="">{completed ? t("Finished courses") : t("All active courses")}</option>
                  {courses.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.name}
                    </option>
                  ))}
                  <option value="switch">
                    {completed ? t("All active courses") : t("Finished courses")}
                  </option>
                </select>
                <select
                  aria-label={t("Course list")}
                  value={completed ? "finished" : "active"}
                  className="hidden min-h-10 min-w-0 max-w-60 truncate rounded-radius-md border border-border bg-surface px-2 text-sm text-text lg:block"
                  onChange={(event) =>
                    navigate(
                      event.target.value === "finished" ? "grades" : "assignments",
                      "",
                      event.target.value === "finished",
                    )
                  }
                >
                  <option value="active">{t("Active courses")}</option>
                  <option value="finished">{t("Finished courses")}</option>
                </select>
                <div className="hidden lg:block">{refreshButton}</div>
              </div>
            </div>
            {selected && (
              <div className="mt-5 hidden min-w-0 items-center gap-2 text-sm text-text-secondary lg:flex">
                <button
                  type="button"
                  className="shrink-0 py-2 text-accent hover:underline"
                  onClick={() => navigate(tab, "")}
                >
                  {t("All Courses")}
                </button>
                <ChevronRightIcon className="size-3 shrink-0 rtl:rotate-180" aria-hidden="true" />
                <span className="truncate font-medium text-text">{selected.name}</span>
              </div>
            )}
            <nav
              aria-label={t("Coursework")}
              className="mb-4 mt-2 flex gap-5 overflow-x-auto border-b border-border sm:mb-6 sm:mt-4 sm:gap-8"
            >
              {tabsList.map((key) => (
                <button
                  type="button"
                  key={key}
                  aria-current={tab === key ? "page" : undefined}
                  onClick={() => navigate(key)}
                  className="min-h-12 shrink-0 border-b-2 border-transparent text-sm font-medium text-text-secondary hover:text-text aria-[current=page]:border-accent aria-[current=page]:text-text"
                >
                  {tabs[key]}
                </button>
              ))}
            </nav>
            {data && !!data.incomplete.length && (
              <p role="status" className="mb-4 text-sm leading-relaxed text-text-secondary">
                {t("Canvas could not load {parts}. Some work may be missing.", {
                  parts: data.incomplete.map((part) => labels[part]).join(", "),
                })}
                <button
                  type="button"
                  className="ms-2 min-h-11 font-medium text-accent underline"
                  onClick={refresh}
                >
                  {t("Try again")}
                </button>
              </p>
            )}
            {error != null ? (
              <div>
                <div role="alert" className="rounded-radius-lg border border-border bg-surface p-5 text-sm">
                  <p>
                    {error === 412
                      ? t("Connect Canvas in Settings")
                      : error === 409
                        ? t("Reconnect Canvas in Settings")
                        : error === 403
                          ? t("Canvas has restricted access to this course")
                          : t("Could not load coursework from Canvas")}
                  </p>
                  {disconnected ? (
                    <Link
                      href="/settings#canvas"
                      className="mt-3 inline-flex min-h-11 items-center rounded-radius-md bg-action px-4 font-medium text-on-action hover:bg-action-hover"
                    >
                      {t("Canvas settings")}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className="mt-1 min-h-11 font-medium text-accent underline"
                      onClick={refresh}
                    >
                      {t("Try again")}
                    </button>
                  )}
                </div>
                {overview.error != null && <SavedAssignments saved={saved} />}
              </div>
            ) : !data || (selected && !book) ? (
              <div role="status" className="py-8 text-sm text-text-secondary">
                {t("Loading...")}
              </div>
            ) : !selected && (tab === "grades" || completed) ? (
              courses.length ? (
                <>
                  {tab !== "grades" && (
                    <p className="mb-5 text-sm text-text-secondary">
                      {t("Select a finished course to see its assignments and feedback.")}
                    </p>
                  )}
                  <CourseGrades courses={courses} onSelect={(id) => navigate(tab, id)} />
                </>
              ) : (
                <p className="text-sm text-text-secondary">{t("No courses found")}</p>
              )
            ) : tab === "grades" && book ? (
              <GradeBreakdown
                key={book.course.id}
                book={book}
                now={now}
                open={(item) =>
                  setSelection({
                    source: "coursework",
                    domain: data.domain,
                    courseId: book.course.id,
                    course_name: book.course.name,
                    item,
                    feedback: book.feedback?.[item.id],
                  })
                }
              />
            ) : (
              <CourseworkList
                key={`${tab}:${courseId}`}
                overview={data}
                book={book}
                saved={saved}
                feedback={tab === "feedback"}
                open={setSelection}
                now={now}
              />
            )}
          </div>
        </main>
      </div>
      <MobileBottomNavigation />
      {selection && (
        <AssignmentDetails
          assignment={selection}
          initialSection={
            tab === "feedback" || (tab === "grades" && !!selection.item.submission?.graded_at)
              ? "feedback"
              : "brief"
          }
          onClose={() => setSelection(null)}
          onSubmitted={refresh}
        />
      )}
    </div>
  );
}

export default function CourseworkPage() {
  const { userId } = useWorkspaceSession();
  return (
    <Suspense>
      <Coursework key={userId} userId={userId} />
    </Suspense>
  );
}
