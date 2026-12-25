// @vitest-environment jsdom

import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MobileCalendar from "@/components/calendar/mobile-calendar";

const mocks = vi.hoisted(() => ({
  phoneView: "list",
  exams: [] as unknown[],
  setPhoneView: vi.fn(),
}));

vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({
    activeLocale: "en",
    t: (key: string) => key,
  }),
}));

vi.mock("@/lib/notes/state/calendar", () => {
  const state = {
    get phoneView() { return mocks.phoneView; },
    get exams() { return mocks.exams; },
    setPhoneView: mocks.setPhoneView,
    goToToday: vi.fn(),
    currentDate: "2026-08-15T12:00:00.000Z",
    selectedDate: "2026-08-15",
    setSelectedDate: vi.fn(),
    timeBlocks: [],
    reviewDates: new Set<string>(),
    loading: false,
    error: null,
  };
  return {
    default: (selector?: (value: typeof state) => unknown) =>
      selector ? selector(state) : state,
  };
});

vi.mock("@/lib/notes/state/assignments", () => {
  const state = { assignments: [] };
  return {
    default: (selector?: (value: typeof state) => unknown) =>
      selector ? selector(state) : state,
  };
});

vi.mock("@/components/calendar/day-agenda", () => ({
  default: () => <div>Day agenda</div>,
}));

const props = {
  onAddTask: vi.fn(),
  onRetry: vi.fn(),
  onOpenTasks: vi.fn(),
  onPlanStudy: vi.fn(),
  onSubscribe: vi.fn(),
  onMove: vi.fn(),
};

describe("MobileCalendar", () => {
  beforeEach(() => {
    mocks.phoneView = "list";
    mocks.exams = [];
  });

  it("opens on the list and switches to the other views", () => {
    render(<MobileCalendar {...props} />);
    expect(screen.getByRole("button", { name: "List" }).getAttribute("aria-pressed")).toBe("true");
    for (const [name, view] of [["Day", "day"], ["Week", "week"], ["Month", "month"]]) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(mocks.setPhoneView).toHaveBeenLastCalledWith(view);
    }
  });

  it("lists an exam inside the next two weeks and leaves out a later one", () => {
    const exam = { canvas_course_id: null, study_map_id: null, note_ids: null };
    mocks.exams = [
      { ...exam, id: "soon", name: "Databases exam", exam_at: "2026-08-20T09:30:00" },
      { ...exam, id: "later", name: "Networks exam", exam_at: "2026-09-20T09:30:00" },
    ];
    render(<MobileCalendar {...props} />);
    const list = within(screen.getByRole("region", { name: "List" }));
    expect(list.getByText("Databases exam")).toBeTruthy();
    expect(list.queryByText("Networks exam")).toBeNull();
  });

  it("marks the selected day in the month", () => {
    mocks.phoneView = "month";
    render(<MobileCalendar {...props} />);

    const month = document.getElementById("mobile-calendar-month");
    if (!month) throw new Error("Expected an expanded month");
    const selectedDate = within(month).getByRole("button", {
      name: "Saturday, August 15, 2026",
    });
    expect(selectedDate.getAttribute("aria-pressed")).toBe("true");
    // bg-surface on the selected day would override its highlight
    expect(selectedDate.classList.contains("bg-surface")).toBe(false);
  });
});
