// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import useCalendarStore from "@/lib/notes/state/calendar";
import AssignmentTracker from "@/components/assignments/assignment-tracker";
import type { Assignment, AssignmentTab } from "@/lib/notes/state/assignments";

const assignment: Assignment = {
  id: "historic-task",
  title: "Database report",
  description: null,
  source: "manual",
  assignment_type: "manual",
  canvas_course_id: null,
  canvas_assignment_id: null,
  course_name: "Databases",
  course_color: null,
  due_at: "1333-01-01T12:00:00.000Z",
  status: "late",
  estimated_hours: 3,
  logged_hours: 0,
  submitted_at: null,
  score: null,
  points_possible: null,
  created_at: "2026-09-24T12:00:00.000Z",
  updated_at: "2026-09-24T12:00:00.000Z",
};
let displayedAssignments = [assignment];
let selectedTab: AssignmentTab = "late";
const updateAssignment = vi.fn();
const deleteAssignment = vi.fn().mockResolvedValue(true);

vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({ t: (key: string) => key, activeLocale: "en" }),
}));
vi.mock("@/lib/notes/state/assignments", () => ({
  default: () => ({
    assignments: displayedAssignments,
    loading: false,
    hasLoaded: true,
    error: null,
    courseFilter: [],
    activeTab: selectedTab,
    includeAll: true,
    includeArchived: false,
    fetchAssignments: vi.fn().mockResolvedValue(undefined),
    updateAssignment,
    deleteAssignment,
  }),
}));
vi.mock("@/lib/notes/state/pomodoro", () => ({ default: () => vi.fn() }));
vi.mock("@/lib/notes/state/courses", () => ({
  default: () => ({ settings: {}, fetchSettings: vi.fn().mockResolvedValue(undefined) }),
}));
vi.mock("@/components/assignments/new-task-modal", () => ({
  default: ({ open, assignment }: { open: boolean; assignment?: Assignment | null }) =>
    open ? <div role="dialog" aria-label={assignment ? "Edit task" : "New Task"} /> : null,
}));
vi.mock("@/components/course-visibility/course-visibility-manager", () => ({
  CourseVisibilityDialog: () => null,
  mergeCourseVisibilityItems: () => [],
}));

beforeEach(() => {
  displayedAssignments = [assignment];
  selectedTab = "late";
  updateAssignment.mockReset();
  updateAssignment.mockResolvedValue(assignment);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function chooseAction(name: string) {
  fireEvent.click(screen.getByRole("button", { name: "Actions for {title}" }));
  fireEvent.click(await screen.findByRole("menuitem", { name }));
}

describe("assignment tracker", () => {
  it.each(["compact", "full"] as const)("schedules a linked assignment from the %s tracker", async (surface) => {
    const createTimeBlock = vi.fn().mockResolvedValue({ id: "block-1" });
    useCalendarStore.setState({ createTimeBlock, timeBlocks: [] });
    render(<AssignmentTracker surface={surface} />);
    await chooseAction("Add study block");
    const dialog = await screen.findByRole("dialog", { name: "Add study block" });
    expect(within(dialog).getByLabelText("Title").getAttribute("readonly")).not.toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Date"), { target: { value: "2026-12-01" } });
    fireEvent.change(within(dialog).getByLabelText("Start"), { target: { value: "09:00" } });
    fireEvent.change(within(dialog).getByLabelText("End"), { target: { value: "10:00" } });
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(createTimeBlock).toHaveBeenCalledWith({
      assignment_id: assignment.id,
      title: assignment.title,
      starts_at: new Date(2026, 11, 1, 9).toISOString(),
      ends_at: new Date(2026, 11, 1, 10).toISOString(),
    }));
  });

  it("keeps very old due dates and hour estimates readable", () => {
    render(<AssignmentTracker surface="compact" />);

    const card = screen.getByRole("article");
    expect(within(card).getByRole("button", { name: "Database report" })).toBeTruthy();
    expect(within(card).getByText("Overdue")).toBeTruthy();
    expect(within(card).getByText("0 / 3h")).toBeTruthy();
    expect(screen.queryByText(/\d{5,}d overdue/)).toBeNull();
  });

  it("keeps New Task above a long scrollable list in the mobile task pane", () => {
    displayedAssignments = Array.from({ length: 12 }, (_, index) => ({
      ...assignment,
      id: `task-${index}`,
      title: `Task ${index}`,
    }));
    render(<AssignmentTracker surface="full" />);

    const create = screen.getByRole("button", { name: "New Task" });
    const list = screen.getByRole("tabpanel");
    expect(create.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole("article")).toHaveLength(12);
    fireEvent.click(create);
    expect(screen.getByRole("dialog", { name: "New Task" })).toBeTruthy();
  });

  it("keeps task creation available in the compact notes inspector", () => {
    render(<AssignmentTracker surface="compact" />);

    fireEvent.click(screen.getByRole("button", { name: "New Task" }));

    expect(screen.getByRole("dialog", { name: "New Task" })).toBeTruthy();
  });

  it("hides its New Task control when the parent supplies one", () => {
    render(<AssignmentTracker surface="compact" showNewTaskButton={false} />);

    expect(screen.queryByRole("button", { name: "New Task" })).toBeNull();
  });

  it("edits and deletes only the student's own tasks", async () => {
    render(<AssignmentTracker surface="compact" />);
    await chooseAction("Edit task");
    expect(screen.getByRole("dialog", { name: "Edit task" })).toBeTruthy();

    cleanup();
    render(<AssignmentTracker surface="compact" />);
    await chooseAction("Delete");
    expect(deleteAssignment).not.toHaveBeenCalled();
    const confirm = await screen.findByRole("alertdialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleteAssignment).toHaveBeenCalledWith("historic-task"));

    cleanup();
    displayedAssignments = [{ ...assignment, id: "canvas-task", source: "canvas" }];
    render(<AssignmentTracker surface="compact" />);
    fireEvent.click(screen.getByRole("button", { name: "Actions for {title}" }));
    await screen.findByRole("menuitem", { name: "Add study block" });
    expect(screen.queryByRole("menuitem", { name: /Edit task|Delete/ })).toBeNull();
  });

  it("marks only work that has hours left and nothing in the calendar", () => {
    const due_at = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const upcoming = { ...assignment, due_at, status: "upcoming" as const };
    displayedAssignments = [
      { ...upcoming, id: "none", title: "None planned", planned_minutes: 0 },
      { ...upcoming, id: "part", title: "Part planned", planned_minutes: 60 },
      { ...upcoming, id: "logged", title: "All logged", logged_hours: 3 },
    ];
    selectedTab = "upcoming";
    render(<AssignmentTracker surface="compact" />);
    expect(screen.getAllByText("No time planned")).toHaveLength(1);
    expect(screen.getByText("About {hours} h of study still to plan")).toBeTruthy();

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "part" } });
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });

  it("shows completed state and lets a task be undone", async () => {
    displayedAssignments = [{ ...assignment, status: "done" }];
    selectedTab = "done";
    render(<AssignmentTracker surface="compact" />);

    const card = screen.getByRole("article");
    expect(within(card).getByText("Done")).toBeTruthy();
    const undo = within(card).getByRole("button", { name: "Undo" });
    expect(undo.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(undo);
    await waitFor(() =>
      expect(updateAssignment).toHaveBeenCalledWith("historic-task", {
        status: "upcoming",
      }),
    );
  });
});
