// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({
    t: (message: string, values?: Record<string, string | number>) =>
      message.replace(/\{(\w+)\}/g, (_, key: string) =>
        String(values?.[key] ?? `{${key}}`),
      ),
  }),
}));

import CanvasProgressPanel from "@/components/settings/canvas/canvas-progress-panel";

describe("CanvasProgressPanel", () => {
  it("shows course discovery without an ETA", () => {
    render(
      <CanvasProgressPanel
        isImporting
        isDiscovering
        isSyncing={false}
        progress={{ percent: 0, completed: 0, total: 0 }}
        importSummary={null}
        recentLogs={[]}
        markerColdStarting={false}
        estimatedSecsRemaining={120}
        discovery={{ completedCourses: 2, totalCourses: 5, stage: "files", filesFound: 8 }}
      />,
    );

    expect(screen.getByText("Finding files...")).toBeTruthy();
    expect(screen.getByText("2 of 5 courses checked")).toBeTruthy();
    expect(screen.queryByText("2m left")).toBeNull();
    expect(screen.getByText(/continues in the background/)).toBeTruthy();
  });

  it("distinguishes a queued job from active discovery", () => {
    render(
      <CanvasProgressPanel
        isImporting
        isDiscovering
        isSyncing={false}
        jobStatus="queued"
        progress={{ percent: 0, completed: 0, total: 0 }}
        importSummary={null}
        recentLogs={[]}
        markerColdStarting={false}
        estimatedSecsRemaining={null}
      />,
    );

    expect(screen.getByText("Queued")).toBeTruthy();
    expect(screen.getByText("Canvas files will be checked when a worker is available.")).toBeTruthy();
    expect(screen.queryByText("Finding files...")).toBeNull();
  });

  it("keeps one failed file separate from an active import", () => {
    render(
      <CanvasProgressPanel
        isImporting
        isDiscovering={false}
        isSyncing={false}
        progress={{ percent: 33, completed: 1, total: 3 }}
        importSummary={null}
        recentLogs={[{ status: "error", filename: "restricted.pdf", errorMessage: "File unavailable" }]}
        markerColdStarting={false}
        estimatedSecsRemaining={null}
      />,
    );

    expect(screen.getByText("Importing... (1/3)")).toBeTruthy();
    expect(screen.getByText("One failed or restricted file does not stop the other files.")).toBeTruthy();
    expect(screen.queryByText("Import stopped")).toBeNull();
  });

  it("lists hidden course sections as a note, not as failed files", () => {
    render(
      <CanvasProgressPanel
        isImporting
        isDiscovering={false}
        isSyncing
        progress={{ percent: 0, completed: 0, total: 1, restrictedCourses: 17 }}
        importSummary={null}
        recentLogs={[
          {
            status: "pending_marker",
            filename: "Week 5 Streams.pdf",
            updatedAt: new Date().toISOString(),
          },
          {
            status: "forbidden",
            filename: "CT326-Programming-III (files)",
            errorMessage: "Course files restricted by lecturer",
            courseSection: true,
          },
        ]}
        markerColdStarting={false}
        estimatedSecsRemaining={null}
      />,
    );

    expect(screen.getByText("Checking for updates... (0/1)")).toBeTruthy();
    expect(screen.getByText(/in 17 of your courses/)).toBeTruthy();
    expect(screen.getByText("Waiting for the document processor")).toBeTruthy();
    expect(screen.queryByText(/Failed \/ Restricted/)).toBeNull();
    expect(screen.queryByText("CT326-Programming-III (files)")).toBeNull();
    expect(
      screen.queryByText("One failed or restricted file does not stop the other files."),
    ).toBeNull();
  });

  it("reports a terminal run with failures as failed", () => {
    render(
      <CanvasProgressPanel
        isImporting={false}
        isDiscovering={false}
        isSyncing={false}
        progress={{ percent: 100, completed: 0, total: 39 }}
        importSummary={{ imported: 0, forbidden: 17, failed: 22, skipped: 0 }}
        recentLogs={[
          {
            status: "error",
            filename: "lecture.pdf",
            errorMessage: "Storage upload failed for lecture.pdf",
            updatedAt: new Date().toISOString(),
          },
        ]}
        markerColdStarting={false}
        estimatedSecsRemaining={null}
      />,
    );

    expect(screen.getByText("Import failed")).toBeTruthy();
    expect(
      screen
        .getByText("This file could not be imported.")
        .getAttribute("title"),
    ).toBe("Storage upload failed for lecture.pdf");
  });


});


it("explains skipped Trash courses after the run completes", () => {
  render(<CanvasProgressPanel isImporting={false} isDiscovering={false} isSyncing={false}
    progress={{ percent: 100, completed: 0, total: 0 }} importSummary={{ imported: 0, forbidden: 0, failed: 0, skipped: 0 }}
    recentLogs={[]} markerColdStarting={false} estimatedSecsRemaining={null}
    discovery={{ completedCourses: 2, totalCourses: 2, stage: "files", filesFound: 0, skippedCourses: ["CS101"] }} />);
  expect(screen.getByText(/Restore them to include/).textContent).toContain("CS101");
  expect(screen.getByText("Completed with issues")).toBeTruthy();
});

it("shows an inaccessible-only run as finished with readable section errors", () => {
  render(<CanvasProgressPanel isImporting={false} isDiscovering={false} isSyncing={false}
    terminalStatus="complete" progress={{ percent: 100, completed: 0, total: 0 }}
    importSummary={{ imported: 0, forbidden: 0, failed: 1, skipped: 0 }}
    recentLogs={[{ status: "error", filename: "Old course / modules", errorMessage: "Canvas modules request failed: Canvas API error: 404", courseSection: true }]}
    markerColdStarting={false} estimatedSecsRemaining={null} />);
  expect(screen.getByText("Completed with issues")).toBeTruthy();
  expect(screen.getByText("100%")).toBeTruthy();
  expect(screen.getByText("Old course / modules")).toBeTruthy();
  expect(screen.getByText(/Canvas did not make this section available/)).toBeTruthy();
  expect(screen.queryByText("Import failed")).toBeNull();
});

it("distinguishes a partial success from a failed parent with identical counts", () => {
  const panel = (terminalStatus?: "failed") => (
    <CanvasProgressPanel
      isImporting={false}
      isDiscovering={false}
      isSyncing={false}
      terminalStatus={terminalStatus}
      progress={{ percent: 99, completed: 4, total: 5 }}
      importSummary={{ imported: 4, forbidden: 0, failed: 1, skipped: 0 }}
      recentLogs={[]}
      markerColdStarting={false}
      estimatedSecsRemaining={null}
    />
  );
  const { rerender } = render(panel());
  expect(screen.getByText("Completed with issues")).toBeTruthy();

  rerender(panel("failed"));
  expect(screen.getByText("Import failed")).toBeTruthy();
  expect(screen.queryByText("99%")).toBeNull();
});

it("reports a finished run containing only hidden sections as completed with issues", () => {
  render(<CanvasProgressPanel isImporting={false} isDiscovering={false} isSyncing={false}
    terminalStatus="complete" progress={{ percent: 100, completed: 0, total: 0, restrictedCourses: 2 }}
    importSummary={{ imported: 0, forbidden: 0, failed: 0, skipped: 0 }}
    recentLogs={[]} markerColdStarting={false} estimatedSecsRemaining={null} />);
  expect(screen.getByText("Completed with issues")).toBeTruthy();
  expect(screen.getByText(/in 2 of your courses/)).toBeTruthy();
});
