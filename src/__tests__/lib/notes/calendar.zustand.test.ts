// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = {
  getItem: vi.fn(() => null),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function response(body: unknown, ok = true) {
  return { ok, json: vi.fn().mockResolvedValue(body) };
}

async function loadStore() {
  return (await import("@/lib/notes/state/calendar")).default;
}

describe("calendar store", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
    });
    storage.getItem.mockReturnValue(null);
  });

  it("shows linked assignment metadata immediately after creation", async () => {
    const { default: assignments } = await import("@/lib/notes/state/assignments");
    const linkedAssignment = {
      id: "assignment-1", title: "Database report", description: null,
      canvas_course_id: null, canvas_assignment_id: null,
      course_name: "Databases", course_color: "#123456", due_at: null,
      status: "upcoming", estimated_hours: null, logged_hours: 0,
      source: "manual", assignment_type: "manual", submitted_at: null,
      score: null, points_possible: null, created_at: "2026-10-06", updated_at: "2026-10-06",
    } satisfies import("@/lib/notes/state/assignments").Assignment;
    assignments.setState({ assignments: [linkedAssignment] });
    const block = {
      id: "block-1", assignment_id: linkedAssignment.id, title: linkedAssignment.title,
      starts_at: "2026-10-06T09:00:00Z", ends_at: "2026-10-06T10:00:00Z",
      pomodoro_count: 2, completed: false,
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(block)));
    const store = await loadStore();
    const created = await store.getState().createTimeBlock(block);
    expect(created).toMatchObject({ assignment_title: linkedAssignment.title, course_color: "#123456" });
    expect(store.getState().timeBlocks[0]).toEqual(created);
    assignments.setState({ assignments: [] });
  });

  it("keeps the newest time-block request when an older request resolves last", async () => {
    const first = deferred<ReturnType<typeof response>>();
    const second = deferred<ReturnType<typeof response>>();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise),
    );
    const store = await loadStore();

    const oldRequest = store.getState().fetchTimeBlocks("old-start", "old-end");
    const newRequest = store.getState().fetchTimeBlocks("new-start", "new-end");

    second.resolve(response([{ id: "new" }]));
    await newRequest;
    first.resolve(response([{ id: "old" }]));
    await oldRequest;

    expect(store.getState().timeBlocks).toEqual([{ id: "new" }]);
    expect(store.getState().loading).toBe(false);
  });

  it.each(["before", "after"])(
    "keeps the completion toggle when an older refresh resolves %s the save",
    async (order) => {
      const block = {
        id: "block", assignment_id: null, title: "Revision",
        starts_at: "2026-10-06T09:00:00Z", ends_at: "2026-10-06T10:00:00Z",
        pomodoro_count: 2, completed: false,
      };
      const refresh = deferred<ReturnType<typeof response>>();
      const save = deferred<ReturnType<typeof response>>();
      const refreshedBlock = { ...block, title: "Updated revision" };
      vi.stubGlobal("fetch", vi.fn()
        .mockReturnValueOnce(refresh.promise)
        .mockReturnValueOnce(save.promise)
        .mockResolvedValueOnce(response([refreshedBlock])));
      const store = await loadStore();
      store.setState({ timeBlocks: [block] });

      const request = store.getState().fetchTimeBlocks("start", "end");
      const toggle = store.getState().toggleTimeBlockCompleted(block.id);

      if (order === "after") {
        save.resolve(response({}));
        expect(await toggle).toBe(true);
      }
      refresh.resolve(response([refreshedBlock]));
      await request;
      expect(store.getState().timeBlocks).toEqual([{ ...refreshedBlock, completed: true }]);

      if (order === "before") {
        save.resolve(response({}));
        expect(await toggle).toBe(true);
      }
      await store.getState().fetchTimeBlocks("start", "end");
      expect(store.getState().timeBlocks).toEqual([refreshedBlock]);
    },
  );

  const revision = {
    id: "block", assignment_id: null, title: "Revision",
    starts_at: "2026-10-06T09:00:00Z", ends_at: "2026-10-06T10:00:00Z",
    pomodoro_count: 2, completed: false,
  };
  const moved = { ...revision, starts_at: "2026-10-06T15:00:00Z", ends_at: "2026-10-06T16:00:00Z" };
  type Store = Awaited<ReturnType<typeof loadStore>>;

  it.each([
    { write: "move", before: [revision], after: [moved], run: (store: Store) =>
      store.getState().moveTimeBlock("block", new Date(moved.starts_at), new Date(moved.ends_at)) },
    { write: "delete", before: [revision], after: [], run: (store: Store) =>
      store.getState().deleteTimeBlock("block") },
    { write: "add", before: [], after: [moved], run: (store: Store) =>
      store.getState().createTimeBlock({ starts_at: moved.starts_at, ends_at: moved.ends_at }) },
  ])("keeps a saved $write when an older refresh resolves last", async ({ before, after, run }) => {
    const refresh = deferred<ReturnType<typeof response>>();
    vi.stubGlobal("fetch", vi.fn()
      .mockReturnValueOnce(refresh.promise)
      .mockResolvedValueOnce(response(moved))
      .mockResolvedValue(response(after)));
    const store = await loadStore();
    store.setState({ timeBlocks: before });

    const request = store.getState().fetchTimeBlocks("start", "end");
    await run(store);
    refresh.resolve(response(before));
    await request;

    expect(store.getState().timeBlocks).toEqual(after);
    expect(store.getState().loading).toBe(false);
  });

  it("shows an added block once when a refresh already returned it", async () => {
    const save = deferred<ReturnType<typeof response>>();
    vi.stubGlobal("fetch", vi.fn()
      .mockReturnValueOnce(save.promise)
      .mockResolvedValueOnce(response([revision])));
    const store = await loadStore();

    const create = store.getState().createTimeBlock({ starts_at: revision.starts_at, ends_at: revision.ends_at });
    await store.getState().fetchTimeBlocks("start", "end");
    save.resolve(response(revision));
    await create;

    expect(store.getState().timeBlocks).toEqual([revision]);
  });

  it.each(["refresh", "delete"])("keeps the newest exams when an older list resolves after a %s", async (action) => {
    const older = deferred<ReturnType<typeof response>>();
    vi.stubGlobal("fetch", vi.fn()
      .mockReturnValueOnce(older.promise)
      .mockResolvedValue(response([])));
    const store = await loadStore();
    store.setState({ exams: [{ id: "old" }] as never });

    const request = store.getState().fetchExams();
    await (action === "refresh" ? store.getState().fetchExams() : store.getState().deleteExam("old"));
    older.resolve(response([{ id: "old" }]));
    await request;

    expect(store.getState().exams).toEqual([]);
  });

  it("ignores a second completion tap while the first is pending", async () => {
    const pending = deferred<ReturnType<typeof response>>();
    const fetchMock = vi.fn().mockReturnValueOnce(pending.promise)
      .mockResolvedValue(response({}, false));
    vi.stubGlobal("fetch", fetchMock);
    const store = await loadStore();
    store.setState({ timeBlocks: [{
      id: "block", assignment_id: null, title: "Revision",
      starts_at: "2026-10-06T09:00:00Z", ends_at: "2026-10-06T10:00:00Z",
      pomodoro_count: 2, completed: false,
    }] });

    const first = store.getState().toggleTimeBlockCompleted("block");
    const second = store.getState().toggleTimeBlockCompleted("block");
    expect(store.getState().timeBlocks[0].completed).toBe(true);
    pending.resolve(response({}, false));
    expect(await Promise.all([first, second])).toEqual([false, true]);
    expect(store.getState().timeBlocks[0].completed).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps existing data visible when refresh fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({}, false)));
    const store = await loadStore();
    store.setState({ timeBlocks: [{ id: "existing" }] as never });

    await store.getState().fetchTimeBlocks("start", "end");

    expect(store.getState().timeBlocks).toEqual([{ id: "existing" }]);
    expect(store.getState().error).toBe("fetch failed");
  });

  it("moves the selected date and anchor together", async () => {
    const store = await loadStore();
    store.setState({
      view: "week",
      selectedDate: "2026-07-16",
      currentDate: "2026-07-16T11:00:00.000Z",
    });

    store.getState().navigateForward();

    expect(store.getState().selectedDate).toBe("2026-07-23");
    expect(new Date(store.getState().currentDate).getDate()).toBe(23);
  });

  // without the zone the server buckets review days in UTC, so late-evening
  // reviews land on the wrong day for anyone east or west of it
  it("asks for review dates in the browser's time zone", async () => {
    const real = new Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      ...real,
      timeZone: "Europe/Dublin",
    });
    const fetchMock = vi.fn().mockResolvedValue(response({ dates: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const store = await loadStore();

    await store.getState().fetchReviewDates("2026-10-01", "2026-10-31");

    const url = new URL(String(fetchMock.mock.calls[0][0]), "http://localhost");
    expect(url.pathname).toBe("/api/quiz/review-dates");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      start: "2026-10-01",
      end: "2026-10-31",
      tz: "Europe/Dublin",
    });
  });
});
