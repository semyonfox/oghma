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
  dueAt: new Date(at("30T12:00")), unlockAt: null,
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
        { assignmentId: "z", start: at("25T12:00"), end: at("25T12:15") },
      ],
      shortfalls: [{ assignmentId: "a", missingMinutes: 30 }, { assignmentId: "z", missingMinutes: 45 }],
      needsEstimate: [{ assignmentId: "x" }],
    });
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
