import { describe, expect, it } from "vitest";
import { planStudy, type Assignment, type Block } from "@/lib/planner/plan";

const prefs = {
  timezone: "Europe/Dublin", studyStart: "10:00", studyEnd: "18:00",
  days: [0, 1, 2, 3, 4, 5, 6], blockMinutes: 60, dailyMinutes: 180,
};
const at = (time: string) => Date.parse(`2026-03-${time}:00Z`);
const now = at("25T09:00");
const task: Assignment = {
  assignmentId: "a", title: "Draft", estimatedHours: 1,
  dueAt: new Date(at("30T12:00")), unlockAt: null, exam: false,
};
const block: Block = {
  id: "b", assignmentId: "a", planned: true, completed: false,
  start: at("28T11:00"), end: at("28T12:00"),
};

describe("backwards study planning", () => {
  it("uses the last hour before the buffer and keeps the same row on rerun", () => {
    const { add } = planStudy(prefs, [task], [], [], now);
    expect(add).toEqual([{ assignmentId: "a", start: block.start, end: block.end }]);
    expect(planStudy(prefs, [task], [block], [], now)).toMatchObject({ add: [], remove: [] });
  });

  it("keeps a valid session when a deadline moves later and replaces it if brought forward", () => {
    const run = (dueAt: Date) => planStudy(prefs, [{ ...task, dueAt }], [block], [], now);
    expect(run(new Date(at("31T12:00")))).toMatchObject({ add: [], remove: [] });
    expect(run(new Date(at("27T14:00")))).toMatchObject({
      remove: ["b"], add: [{ start: at("25T13:00"), end: at("25T14:00") }],
    });
  });

  it("replaces a missed session and credits completed and pinned sessions only once", () => {
    const blocks = [
      { ...block, completed: true, id: "done", start: at("27T11:00"), end: at("27T12:00") },
      { ...block, planned: false, id: "pin", start: at("28T13:00"), end: at("28T14:00") },
      block,
    ];
    expect(planStudy(prefs, [{ ...task, estimatedHours: 3 }], blocks, [], at("28T12:30")))
      .toMatchObject({ remove: ["b"], add: [{ start: at("30T11:00"), end: at("30T12:00") }] });
  });

  it("gives earlier work priority after opening, reporting only minutes that cannot fit", () => {
    const early = { ...task, unlockAt: new Date(at("25T11:30")), dueAt: new Date(at("25T12:00")) };
    const later = { ...early, assignmentId: "z", dueAt: new Date(at("25T12:15")) };
    const unknown = { ...task, assignmentId: "x", estimatedHours: null };
    expect(planStudy(prefs, [later, unknown, early], [], [], now)).toMatchObject({
      add: [
        { assignmentId: "a", start: at("25T11:30"), end: at("25T12:00") },
      ],
      shortfalls: [{ assignmentId: "a", missingMinutes: 30 }, { assignmentId: "z", missingMinutes: 60 }],
      needsEstimate: [{ assignmentId: "x" }],
    });
  });

  it("splits 75 minutes without a tiny tail but allows a short task in full", () => {
    const run = (estimatedHours: number) => planStudy(prefs, [{ ...task, estimatedHours }], [], [], now);
    expect(run(1.25).add.map(b => (b.end - b.start) / 60_000)).toEqual([45, 30]);
    expect(run(0.25).add).toEqual([{ assignmentId: "a", start: at("28T11:45"), end: at("28T12:00") }]);
  });

  it("uses a skipped gap for the final 15 minutes on the first run", () => {
    const due = { ...task, estimatedHours: 0.75, dueAt: new Date(at("25T11:00")) };
    const busy = [{ start: at("25T10:30"), end: at("25T10:45") }];
    const result = planStudy(prefs, [due], [], busy, now);
    expect(result.shortfalls).toEqual([]);
    const placed = result.add.map((b, i) => ({ ...block, ...b, id: String(i) }));
    expect(planStudy(prefs, [due], placed, busy, now)).toMatchObject({ add: [], remove: [] });
  });

  it("moves a clash and counts other study towards the local daily limit", () => {
    const other = { ...block, id: "other", assignmentId: null, planned: false, start: at("28T09:00"), end: at("28T10:00") };
    const busy = [{ start: at("28T11:00"), end: at("28T13:00") }];
    expect(planStudy({ ...prefs, dailyMinutes: 90 }, [task], [block, other], busy, now))
      .toMatchObject({ remove: ["b"], add: [
        { start: at("28T10:30"), end: at("28T11:00") },
        { start: at("27T17:30"), end: at("27T18:00") },
      ] });
  });

  it("counts focus time once and only for its own task", () => {
    const run = (focus: [string, string, string][], blocks: Block[] = []) => {
      const { add } = planStudy(
        prefs, [{ ...task, estimatedHours: 3 }], blocks, [], now,
        focus.map(([assignmentId, start, end]) => ({ assignmentId, start: at(start), end: at(end) })),
      );
      return add.reduce((total, b) => total + (b.end - b.start) / 60_000, 0);
    };
    const ticked = { ...block, completed: true, start: at("24T10:00"), end: at("24T11:00") };
    const missed = { ...ticked, completed: false };

    expect(run([["a", "24T14:00", "24T14:30"]])).toBe(150);
    expect(run([["b", "24T14:00", "24T14:30"]])).toBe(180);
    expect(run([["a", "24T10:00", "24T10:30"]], [ticked])).toBe(120);
    expect(run([["a", "24T10:45", "24T11:15"]], [ticked])).toBe(105);
    expect(run([["a", "24T10:00", "24T10:30"]], [missed])).toBe(150);
    expect(run([["a", "24T10:33", "24T11:03"]], [ticked])).toBe(120);
    expect(run([["a", "24T14:00", "24T14:30"], ["a", "24T14:15", "24T14:45"]])).toBe(135);
  });

  it.each([
    ["2026-03-29", ["01:00", "00:00"]],
    ["2026-10-25", ["02:00", "01:00", "00:00", "23:00"]],
  ] as const)("counts real hours on %s in Dublin", (date, hours) => {
    const day = Date.parse(date);
    const dueAt = new Date(day + 3 * 86_400_000);
    const { add } = planStudy(
      { ...prefs, studyStart: "00:00", studyEnd: "03:00", days: [0], dailyMinutes: 240 },
      [{ ...task, estimatedHours: 4, dueAt }], [], [], day - 86_400_000,
    );
    expect(add.map(b => new Date(b.start).toISOString().slice(11, 16))).toEqual(hours);
  });
});
