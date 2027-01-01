"use client";

import { toastAiError } from "@/components/ai/ai-error";
import { useEffect, useRef, useState, useEffectEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import useQuizStore from "@/lib/notes/state/quiz";
import useCourseStore from "@/lib/notes/state/courses";
import useI18n from "@/lib/notes/hooks/use-i18n";
import {
  CourseVisibilityDialog,
  mergeCourseVisibilityItems,
  type CourseVisibilityItem,
} from "@/components/course-visibility/course-visibility-manager";
import PageBar from "@/components/navigation/page-bar";
import ExamStrip from "./exam-strip";
import StatsRow from "./stats-row";
import CourseList from "./course-list";
import AchievementsSection from "./achievements-section";
import { browserTimeZone, DEFAULT_TIME_ZONE } from "@/lib/quiz/time-zone";
import type {
  QuizDashboardCourse,
  QuizDashboardSummary,
  QuizSessionStartResponse,
} from "@/lib/quiz/types";

export default function QuizDashboard({
  initialDashboard,
  initialCourses,
}: {
  initialDashboard: QuizDashboardSummary;
  initialCourses: QuizDashboardCourse[];
}) {
  const router = useRouter();
  const { t } = useI18n();
  const { startSession } = useQuizStore();
  const [dashboard, setDashboard] = useState(initialDashboard);
  const [courses, setCourses] = useState(initialCourses);
  const [startingSession, setStartingSession] = useState<string | null>(null);
  const [managerOpen, setManagerOpen] = useState(false);
  const skippedInitialLoad = useRef(false);

  const {
    settings,
    showArchived,
    fetchSettings,
    toggleShowArchived,
    archiveCourse,
    unarchiveCourse,
  } = useCourseStore();

  const loadDashboard = async () => {
    const tz = encodeURIComponent(browserTimeZone());
    const res = await fetch(`/api/quiz/dashboard?tz=${tz}`);
    if (res.ok) setDashboard((await res.json()) as QuizDashboardSummary);
  };

  const loadServerData = async () => {
    const [, coursesRes] = await Promise.all([
      loadDashboard(),
      fetch("/api/quiz/dashboard/courses"),
    ]);

    if (coursesRes.ok) {
      const data = (await coursesRes.json()) as {
        courses: QuizDashboardCourse[];
      };
      setCourses(data.courses);
    }
  };

  useEffect(() => {
    void fetchSettings().catch(() => {});
  }, [fetchSettings]);

  // reloads follow fresh server props, reading the
  // latest loaders through effect events
  const reloadDashboard = useEffectEvent(loadDashboard);
  const reloadServerData = useEffectEvent(loadServerData);
  useEffect(() => {
    if (!skippedInitialLoad.current) {
      skippedInitialLoad.current = true;
      // the server render counted "reviewed today" in UTC
      if (browserTimeZone() !== DEFAULT_TIME_ZONE) {
        void reloadDashboard().catch(() => {});
      }
      return;
    }

    void reloadServerData().catch(() => {
      // Keep the last known server data visible when refresh fails.
    });
  }, [initialCourses, initialDashboard]);

  const visibilityItems = mergeCourseVisibilityItems(
    courses.map((course) => ({
      courseId: course.courseId,
      courseName: course.courseName,
      isActive: course.isActive,
      contextText:
        course.totalCards > 0
          ? t("{dueCount} due · {totalCards} cards", {
              dueCount: course.dueCount,
              totalCards: course.totalCards,
            })
          : t("No quiz cards yet"),
      hasDueItems: course.dueCount > 0,
    })),
    settings,
  );

  const setCoursesActive = async (items: CourseVisibilityItem[], active: boolean) => {
    await Promise.all(items.map((item) => active
      ? unarchiveCourse(item.courseId)
      : archiveCourse(item.courseId, item.courseName)));
    await Promise.all([loadServerData(), fetchSettings()]);
  };

  const requestSession = async (body: {
    filterType: string;
    filterValue?: string;
    exam?: string;
  }): Promise<QuizSessionStartResponse | null> => {
    const fail = (message: string) => {
      toast.error(message);
      return null;
    };
    const connectionFailed = () =>
      fail(t("Could not start quiz session. Please check your connection."));

    const MAX_RETRIES = 5;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      const res = await fetch(`/api/quiz/sessions?tz=${encodeURIComponent(browserTimeZone())}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).catch(() => null);
      if (!res) return connectionFailed();
      if (!res.ok) {
        const failure = await res.json().catch(() => ({}));
        toastAiError(
          t,
          typeof failure.error === "string" ? failure.error : "Could not start quiz session. Please try again.",
        );
        return null;
      }
      if (res.status !== 202) return (await res.json().catch(() => null)) ?? connectionFailed();

      // questions are being generated in the background, so retry after a delay
      const { retryAfter = 3 } = await res.json().catch(() => ({}));
      if (attempt === 1) {
        toast.info(t("quiz.generating_questions"), { duration: retryAfter * 1000 * MAX_RETRIES });
      }
      if (attempt < MAX_RETRIES) await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
    }
    return fail(t("quiz.generating_timeout"));
  };

  const startReview = async (courseId: string | null, exam?: string) => {
    if (startingSession) return;
    setStartingSession(courseId ?? "all");
    const session = await requestSession(courseId === null
      ? { filterType: "all", exam }
      : { filterType: "course", filterValue: courseId });
    if (!session) {
      setStartingSession(null);
      return;
    }
    if (session.generationWarning) toastAiError(t, session.generationWarning);
    startSession(session.sessionId, session.cardIds, session.question);
    router.push(`/quiz/session/${session.sessionId}`);
  };

  const startButton = (className: string) => (
    <button
      type="button"
      onClick={() => void startReview(null)}
      disabled={
        !!startingSession ||
        (dashboard.dueCount === 0 &&
          (dashboard.totalCards > 0 || !dashboard.hasContent))
      }
      className={`inline-flex items-center justify-center gap-2 bg-action font-semibold text-on-action transition-colors hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      {startingSession === "all" ? t("quiz.loading") : t("Start Review")}
      <span aria-hidden="true">→</span>
    </button>
  );

  return (
    <>
      <PageBar
        title={t("quiz.title")}
        detail={t("quiz.cards_due_summary", {
          dueCount: dashboard.dueCount,
          totalCards: dashboard.totalCards,
        })}
        actions={startButton("h-8 rounded-radius-md px-3 text-xs")}
      />
      <div className="max-w-container-content mx-auto px-4 py-5 sm:px-6 lg:py-6">
        {/* phones show the title and counts in the app header, as in the mockup */}
        {startButton("mb-4 min-h-12 w-full rounded-radius-lg px-5 text-sm sm:mb-6 lg:hidden")}

        <ExamStrip courses={courses.filter((course) => course.isActive)} onReview={(id) => void startReview(null, id)} disabled={!!startingSession} />

        <StatsRow summary={dashboard} />

        <div className="mt-6">
          <CourseList
            courses={courses}
            summary={dashboard}
            onSelectCourse={(courseId) => void startReview(courseId)}
            loadingCourseId={startingSession}
            showArchived={showArchived}
            onToggleArchived={toggleShowArchived}
            onOpenManager={() => setManagerOpen(true)}
          />
        </div>

        <AchievementsSection />

        <CourseVisibilityDialog
          open={managerOpen}
          onClose={() => setManagerOpen(false)}
          items={visibilityItems}
          onToggleCourse={(item, active) => setCoursesActive([item], active)}
          onArchiveAllNoDue={(items) => setCoursesActive(items, false)}
          onRestoreAll={(items) => setCoursesActive(items, true)}
        />
      </div>
    </>
  );
}
