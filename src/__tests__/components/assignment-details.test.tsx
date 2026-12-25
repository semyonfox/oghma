// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import AssignmentDetails from "@/components/assignments/assignment-details";
import type { Assignment } from "@/lib/notes/state/assignments";
vi.mock("@/lib/notes/hooks/use-i18n", () => ({ default: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/assignments/assignment-materials", () => ({ default: () => <div>Materials</div> }));
const cache = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@/lib/notes/cache", () => ({
  uiCache: {
    getItem: async (key: string) => cache.get(key),
    setItem: async (key: string, value: unknown) => cache.set(key, value),
    removeItemIf: async (key: string, matches: (value: unknown) => boolean) => {
      if (matches(cache.get(key))) cache.delete(key);
    },
  },
}));
const assignment: Assignment = {
  id: "task-1", title: "Essay", description: "Read chapter 2", source: "canvas", assignment_type: "assignment",
  canvas_course_id: "1", canvas_assignment_id: "2", course_name: "History", course_color: null,
  due_at: null, status: "upcoming", estimated_hours: null, logged_hours: 0, submitted_at: null,
  score: null, points_possible: 10, created_at: "2026-09-21", updated_at: "2026-09-21",
};
const details = {
  url: "https://school.instructure.com/courses/1/assignments/2", description: "<p>Write an essay</p>",
  types: ["online_text_entry"], trackerId: null, draftKey: "test-draft", reviewKey: "review-a",
  assignment: { id: "2", name: "Essay" }, extensions: [], maxBytes: 12000, restriction: null, pledge: null, pledges: [], attempt: 0,
  allowedAttempts: 2, history: [], feedback: null, contentImport: false,
};
const submitted = {
  submitted: true, id: "456", pledge: null, receipt: {
    attempt: 1, submittedAt: "2026-12-01T10:01:00Z", type: "online_text_entry",
    files: [], text: "My essay", url: null, late: false, grade: null, score: null,
  },
};
afterEach(() => { cleanup(); cache.clear(); vi.unstubAllGlobals(); });
describe("assignment details", () => {
  it("requires review before sending coursework", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(details))).mockResolvedValueOnce(Response.json(submitted)).mockResolvedValueOnce(new Response("[]"));
    vi.stubGlobal("fetch", fetch);
    render(<AssignmentDetails assignment={assignment} onClose={vi.fn()} />);
    await screen.findByText("Write an essay");
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(screen.getByLabelText("Your submission").hasAttribute("disabled")).toBe(false));
    fireEvent.change(screen.getByLabelText("Your submission"), { target: { value: "My essay" } });
    fireEvent.click(screen.getByRole("button", { name: "Review submission" }));
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Confirm submission" }));
    await screen.findByText("Submitted to Canvas");
    expect(screen.getByText(/Submission ID/).textContent).toContain("456");
    expect(fetch.mock.calls[1][1]).toMatchObject({ method: "POST", body: JSON.stringify({ type: "online_text_entry", content: "My essay" }) });
    expect(fetch.mock.calls[1][1].headers.get("X-Assignment-Review")).toBe("review-a");
    expect(fetch).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(fetch.mock.calls[2][0]).toMatch(/^\/api\/assignments/);
  });
  it("needs the pledge ticked again after Canvas refuses, and keeps the answer", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...details, pledge: "This is my own work" }))
      .mockResolvedValueOnce(Response.json({ code: "canvas_rejected", reason: "Submissions are paused" }, { status: 422 }));
    vi.stubGlobal("fetch", fetch);
    render(<AssignmentDetails assignment={assignment} onClose={vi.fn()} initialSection="submit" />);
    const input = await screen.findByLabelText("Your submission");
    await waitFor(() => expect(input.hasAttribute("disabled")).toBe(false));
    fireEvent.change(input, { target: { value: "Final text" } });
    fireEvent.click(screen.getByRole("button", { name: "Review submission" }));
    const confirm = () => screen.getByRole("button", { name: "Confirm submission" });
    fireEvent.click(confirm());
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("checkbox", { name: "This is my own work" }));
    fireEvent.click(confirm());
    await screen.findByText("Submissions are paused");
    expect(fetch.mock.calls[1][1].headers.get("X-Pledge-Accepted")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Back to editing" }));
    expect(screen.getByLabelText("Your submission")).toHaveProperty("value", "Final text");
    fireEvent.click(screen.getByRole("button", { name: "Review submission" }));
    expect(screen.getByRole("checkbox", { name: "This is my own work" })).toHaveProperty("checked", false);
    expect(confirm()).toHaveProperty("disabled", true);
  });
  it("warns when review runs past the deadline and keeps the answer when Canvas closes", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
      const task = { ...details.assignment, due_at: "2026-12-01T10:01:00Z", lock_at: "2026-12-01T10:02:00Z" };
      vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ ...details, assignment: task })));
      await act(async () => {
        render(<AssignmentDetails assignment={assignment} onClose={vi.fn()} initialSection="submit" />);
      });
      fireEvent.change(screen.getByLabelText("Your submission"), { target: { value: "My essay" } });
      fireEvent.click(screen.getByRole("button", { name: "Review submission" }));
      expect(screen.queryByText(/Canvas may mark this late/)).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(61000); });
      expect(screen.getByText(/Canvas may mark this late/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Confirm submission" })).toHaveProperty("disabled", false);
      await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
      expect(screen.getByText("The submission window has closed.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Confirm submission" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Back to editing" }));
      expect(screen.getByLabelText("Your submission")).toHaveProperty("value", "My essay");
    } finally {
      vi.useRealTimers();
    }
  });
  it("ignores swipe-to-dismiss while a submission is saving", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(details))).mockReturnValueOnce(new Promise(() => {})));
    const close = vi.fn();
    render(<AssignmentDetails assignment={assignment} onClose={close} />);
    await screen.findByText("Write an essay");
    const title = screen.getByRole("heading", { name: "Essay" });
    const drag = () => {
      const at = (y: number) => ({ touches: [{ identifier: 0, clientX: 100, clientY: y }], cancelable: true });
      fireEvent.touchStart(title, at(100));
      fireEvent.touchMove(title, at(190));
      fireEvent.touchEnd(title, { touches: [], changedTouches: at(190).touches, cancelable: true });
    };
    drag();
    expect(close).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(screen.getByLabelText("Your submission").hasAttribute("disabled")).toBe(false));
    fireEvent.change(screen.getByLabelText("Your submission"), { target: { value: "My essay" } });
    fireEvent.click(screen.getByRole("button", { name: "Review submission" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm submission" }));
    await screen.findByRole("button", { name: "Submitting..." });
    drag();
    expect(close).toHaveBeenCalledOnce();
  });
  it("opens linked and submitted files in the window and returns to where they were opened", async () => {
    const fetch = vi.fn().mockImplementation(async (path: string) => path.includes("/file?")
      ? new Response("Draw a lighthouse", { headers: { "Content-Type": "text/plain" } })
      : Response.json({
          ...details, description: '<a href="/courses/1/files/3">Poster brief</a><a href="/courses/9/files/4">Other course</a>',
          history: [{ ...submitted.receipt, type: "online_upload", files: [{ id: "8", name: "poster.txt", size: 9 }] }],
        }));
    vi.stubGlobal("fetch", fetch);
    render(<AssignmentDetails assignment={assignment} onClose={vi.fn()} />);
    const link = await screen.findByRole("link", { name: "Poster brief" });
    expect(fireEvent.click(screen.getByRole("link", { name: "Other course" }))).toBe(true);
    link.focus();
    fireEvent.click(link);
    await screen.findByText("Draw a lighthouse");
    const opened = () => new URL(fetch.mock.lastCall?.[0], "http://localhost").searchParams;
    expect(Object.fromEntries(opened())).toEqual({ domain: "school.instructure.com", courseId: "1", assignmentId: "2", fileId: "3" });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByText("Draw a lighthouse")).toBeNull();
    expect(document.activeElement).toBe(link);
    fireEvent.click(screen.getByRole("button", { name: /Attempts/ }));
    fireEvent.click(screen.getByRole("button", { name: "poster.txt" }));
    await screen.findByText("Draw a lighthouse");
    expect(opened().get("attempt")).toBe("1");
  });
  it("sanitizes imported HTML and links unsupported submission types to Canvas", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...details, types: [], restriction: "external", description: '<p>Instructions</p><a href="/courses/1/files/3">Reading</a><script>alert(1)</script><a href="javascript:alert(1)">Bad link</a><div style="position:fixed;inset:0" class="fixed inset-0 z-50">Overlay</div>' }))));
    render(<AssignmentDetails assignment={assignment} onClose={vi.fn()} />);
    await screen.findByText("Instructions", { selector: "p" });
    expect(screen.getByRole("dialog").querySelector("script")).toBeNull();
    expect(screen.getByText("Bad link").getAttribute("href")).toBeNull();
    const overlay = screen.getByText("Overlay");
    expect(overlay.getAttribute("style")).toBeNull();
    expect(overlay.getAttribute("class")).toBeNull();
    expect(screen.getByRole("link", { name: "Reading" }).getAttribute("href")).toBe("https://school.instructure.com/courses/1/files/3");
    expect(screen.getByRole("link", { name: /Open in Canvas/ }).getAttribute("href")).toBe(details.url);
    expect(screen.queryByRole("button", { name: "Review submission" })).toBeNull();
  });
  it("recovers both the formatted answer and a separate URL after closing", async () => {
    const twoTypes = { ...details, types: ["online_text_entry", "online_url"] };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(twoTypes)));
    const open = () => render(<AssignmentDetails assignment={assignment} onClose={vi.fn()} initialSection="submit" />);
    const first = open();
    const input = await screen.findByLabelText<HTMLTextAreaElement>("Your submission");
    await waitFor(() => expect(input.hasAttribute("disabled")).toBe(false));
    fireEvent.change(input, { target: { value: "Not a URL" } });
    input.setSelectionRange(6, 9);
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    fireEvent.click(screen.getByRole("button", { name: /Website URL/ }));
    expect(screen.getByRole("textbox")).toHaveProperty("value", "");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "https://example.edu/work" } });
    first.unmount();
    open();
    await screen.findByText("Draft restored");
    expect(screen.getByRole("textbox")).toHaveProperty("value", "Not a **URL**");
    fireEvent.click(screen.getByRole("button", { name: "Review submission" }));
    expect(screen.getByText("URL").tagName).toBe("STRONG");
    fireEvent.click(screen.getByRole("button", { name: "Back to editing" }));
    fireEvent.click(screen.getByRole("button", { name: /Website URL/ }));
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveProperty("value", "https://example.edu/work"));
  });
  it("does not offer another write when Canvas returned no usable receipt", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(details)).mockResolvedValueOnce(Response.json({ submitted: true }));
    vi.stubGlobal("fetch", fetch);
    render(<AssignmentDetails assignment={assignment} onClose={vi.fn()} initialSection="submit" />);
    const input = await screen.findByLabelText("Your submission");
    await waitFor(() => expect(input.hasAttribute("disabled")).toBe(false));
    fireEvent.change(input, { target: { value: "Final text" } });
    fireEvent.click(screen.getByRole("button", { name: "Review submission" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm submission" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Check Canvas");
    expect(screen.queryByRole("button", { name: "Confirm submission" })).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("shows an accepted pledge with its attempt, and one that never became an attempt", async () => {
    const pledge = { id: "123e4567-e89b-42d3-a456-426614174001", pledge: "This is my own work", acceptedAt: "2026-12-01T10:01:00.000Z", outcome: "sent", attempt: 1 };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      ...details, history: [submitted.receipt],
      pledges: [{ ...pledge, id: "123e4567-e89b-42d3-a456-426614174002", pledge: "Older wording", outcome: "refused", attempt: null }, pledge],
    })));
    render(<AssignmentDetails assignment={assignment} onClose={vi.fn()} initialSection="history" />);
    expect((await screen.findByRole("article")).textContent).toContain("This is my own work");
    expect(screen.getByRole("article").textContent).not.toContain("Older wording");
    expect(screen.getByText("Older wording").parentElement?.textContent).toContain("Canvas did not accept this submission.");
  });
  it("shows manual task notes without calling Canvas", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    render(<AssignmentDetails assignment={{ ...assignment, source: "manual" }} onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("Read chapter 2")).toBeTruthy());
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps a revision note linked to Canvas without ingesting feedback while imports are paused", async () => {
    const feedback = {
      comments: [{ author_name: "Tutor", comment: "Check timing.", created_at: null }],
      rubric: [{ id: "c", description: "Speed", comment: "Add a trace.", points: 2, possible: 3 }],
    };
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ ...details, feedback }))
      .mockResolvedValueOnce(Response.json({ id: "123e4567-e89b-42d3-a456-426614174001" }));
    vi.stubGlobal("fetch", fetch);
    render(<AssignmentDetails assignment={assignment} onClose={vi.fn()} initialSection="feedback" />);
    await screen.findByText("Check timing.");
    fireEvent.click(screen.getByRole("button", { name: "Create revision note" }));
    await screen.findByRole("link", { name: "Open note" });
    const body = fetch.mock.calls.find(([url]) => url === "/api/notes")?.[1].body;
    expect(body).toContain(details.url);
    expect(body).not.toContain("Check timing.");
    expect(body).not.toContain("Add a trace.");
  });
  it("explains marked work that is not released, and work that opens later", async () => {
    const task = { ...details.assignment, unlock_at: "2099-01-20T09:00:00Z", submission: { posted_at: null, unreleased: true } };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...details, description: null, restriction: "locked", assignment: task })));
    render(<AssignmentDetails assignment={assignment} onClose={vi.fn()} initialSection="feedback" />);
    await screen.findByText("Marked, not released yet");
    expect(screen.queryByText("No grade yet")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Instructions" }));
    expect(screen.getByText(/This assignment opens on/)).toBeTruthy();
    expect(screen.queryByText("No description")).toBeNull();
  });
  it.each([
    [404, "This assignment is gone", "This assignment is gone", false, false],
    [409, "Token expired", "Please reconnect", true, false],
    [502, "Internal wording", "Could not load Canvas details", false, true],
  ])("offers the right next step after a %i", async (status, error, message, reconnect, retry) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error }, { status })));
    render(<AssignmentDetails assignment={assignment} onClose={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toContain(message);
    expect(!!screen.queryByRole("link", { name: "Reconnect Canvas in Settings" })).toBe(reconnect);
    expect(!!screen.queryByRole("button", { name: "Try again" })).toBe(retry);
  });
  it("shows the reconnect message without a Canvas link or submission form on an instance conflict", async () => {
    const error = "Reconnect to the Canvas instance this assignment came from, or sync assignments again.";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ error }, { status: 409 })));
    render(<AssignmentDetails assignment={assignment} onClose={vi.fn()} />);

    expect((await screen.findByRole("alert")).textContent).toContain(error);
    expect(screen.queryByRole("link", { name: /Open in Canvas/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Review submission" })).toBeNull();
  });
});
