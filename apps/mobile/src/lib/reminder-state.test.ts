import test from "node:test";
import assert from "node:assert/strict";
import { plannedReminders } from "./reminder-state.ts";

const local = (day: number, hour: number) => new Date(2027, 2, day, hour).toISOString();
const item = {
  id: "550e8400-e29b-41d4-a716-446655440001",
  title: "CT216 report",
  dueAt: local(12, 17),
  lockAt: local(14, 17),
  checkedAt: local(9, 9),
};

test("reminds 48 and 3 hours before, with the closing date and the last Canvas check", () => {
  const planned = plannedReminders([item], Date.parse(local(9, 10)));
  assert.deepEqual(planned.map(({ at }) => at), [Date.parse(local(10, 17)), Date.parse(local(12, 14))]);
  assert.deepEqual([planned[0].title, planned[0].body], [
    "CT216 report is due in 48 hours",
    "Due Fri 12 Mar, 17:00. Nothing handed in when Canvas was last checked, Tue 9 Mar, 09:00. Canvas accepts it until Sun 14 Mar, 17:00.",
  ]);
});

test("skips reminders whose time has gone, and a closing date that matches the deadline", () => {
  const planned = plannedReminders([{ ...item, lockAt: item.dueAt }], Date.parse(local(11, 9)));
  assert.equal(planned.length, 1);
  assert.doesNotMatch(planned[0].body, /accepts/);
  assert.deepEqual(plannedReminders([item], Date.parse(local(12, 15))), []);
});
