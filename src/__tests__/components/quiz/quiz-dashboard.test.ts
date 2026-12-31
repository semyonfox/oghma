// @vitest-environment jsdom

import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/quiz/exam-strip", () => ({ default: () => null }));

const mocks = vi.hoisted(() => {
  const startSession = vi.fn();
  const archiveCourse = vi.fn().mockResolvedValue(undefined);
  const unarchiveCourse = vi.fn().mockResolvedValue(undefined);
  const fetchSettings = vi.fn().mockResolvedValue(undefined);
  const toggleShowArchived = vi.fn();
  let showArchived = false;
  let timeZone = "UTC";
  const quizStoreState = {
    startSession,
  };

  return {
    startSession,
    archiveCourse,
    unarchiveCourse,
    fetchSettings,
    toggleShowArchived,
    settings: [],
    get showArchived() {
      return showArchived;
    },
    set showArchived(value: boolean) {
      showArchived = value;
    },
    get timeZone() {
      return timeZone;
    },
    set timeZone(value: string) {
      timeZone = value;
    },
    quizStoreState,
  };
});

vi.mock("@/lib/quiz/time-zone", () => ({
  DEFAULT_TIME_ZONE: "UTC",
  browserTimeZone: () => mocks.timeZone,
}));

vi.mock("@/lib/notes/state/quiz", () => ({
  default: Object.assign(() => mocks.quizStoreState, {
    getState: () => mocks.quizStoreState,
  }),
}));

vi.mock("@/lib/notes/state/courses", () => ({
  default: () => ({
    settings: mocks.settings,
    showArchived: mocks.showArchived,
    fetchSettings: mocks.fetchSettings,
    toggleShowArchived: mocks.toggleShowArchived,
    archiveCourse: mocks.archiveCourse,
    unarchiveCourse: mocks.unarchiveCourse,
  }),
}));

vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    error: vi.fn(),
  },
}));

import QuizDashboard from "@/components/quiz/quiz-dashboard";

const initialDashboard = {
  dueCount: 2,
  totalCards: 5,
  mastery: 40,
  reviewedToday: 1,
  weekAccuracy: 50,
  currentStreak: 3,
  longestStreak: 4,
  hasContent: true,
};

const initialCourses = [
  {
    courseId: "42",
    courseName: "Course A",
    totalCards: 3,
    dueCount: 1,
    mastery: 33,
    isActive: true,
  },
];

function okJson(body: unknown) {
  return {
    ok: true,
    json: vi.fn().mockResolvedValue(body),
  };
}

function renderDashboard() {
  return render(React.createElement(QuizDashboard, {
    initialDashboard,
    initialCourses,
  }));
}

function emptyAchievements() {
  return Response.json({ earned: [], next: [], newlyEarned: [] });
}

afterEach(() => vi.unstubAllGlobals());

describe("QuizDashboard archive refresh", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.showArchived = false;
    mocks.timeZone = "UTC";
  });

  it("refetches server-backed quiz data after archiving a course", async () => {
    vi.stubGlobal("fetch", vi.fn(async (path: string) => {
      if (path === "/api/quiz/achievements") return emptyAchievements();
      if (path === "/api/quiz/dashboard?tz=UTC") {
        return Response.json({ ...initialDashboard, reviewedToday: 4 });
      }
      if (path === "/api/quiz/dashboard/courses") {
        return Response.json({ courses: [{ ...initialCourses[0], isActive: false }] });
      }
      throw new Error(`Unexpected request: ${path}`);
    }));
    renderDashboard();
    expect(screen.getByText("Course A")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    const manager = screen.getByRole("dialog");
    fireEvent.click(within(manager).getByRole("button", { name: "Archive {course}" }));
    await within(manager).findByRole("button", { name: "Restore {course}" });
    expect(mocks.archiveCourse).toHaveBeenCalledWith("42", "Course A");

    fireEvent.click(within(manager).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("Course A")).toBeNull();
    expect(screen.getByText("quiz.stats.reviewed_today").parentElement?.textContent).toContain("4");
  });

  it("offers archived courses while they are hidden and lists them once shown", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => emptyAchievements()));
    const courses = [
      ...initialCourses,
      { ...initialCourses[0], courseId: "7", courseName: "Archived course", isActive: false },
    ];
    const dashboard = () => React.createElement(QuizDashboard, { initialDashboard, initialCourses: courses });
    const { rerender } = render(dashboard());
    await waitFor(() => expect(screen.queryByText("Loading...")).toBeNull());

    expect(screen.queryByText("Archived course")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "quiz.courses.show_archived" }));
    expect(mocks.toggleShowArchived).toHaveBeenCalledOnce();

    mocks.showArchived = true;
    rerender(dashboard());
    expect(screen.getByText("Archived course")).toBeTruthy();
  });

  it("uses server-provided quiz stats and courses on the initial render", async () => {
    const fetchMock = vi.fn(async (path: string) => {
      if (path === "/api/quiz/achievements") return emptyAchievements();
      throw new Error(`Unexpected request: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderDashboard();

    expect(screen.getByText("Course A")).toBeTruthy();
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(["/api/quiz/achievements"]);
    await waitFor(() => expect(screen.queryByText("Loading...")).toBeNull());
  });

  it("recounts today's reviews in the browser's zone after a UTC server render", async () => {
    mocks.timeZone = "America/New_York";
    const fetchMock = vi.fn(async (path: string) => {
      if (path === "/api/quiz/achievements") return emptyAchievements();
      return okJson({ ...initialDashboard, reviewedToday: 4 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderDashboard();

    await waitFor(() => expect(screen.getByText("quiz.stats.reviewed_today").parentElement?.textContent).toContain("4"));
    expect(fetchMock).toHaveBeenCalledWith("/api/quiz/dashboard?tz=America%2FNew_York");
  });
});
