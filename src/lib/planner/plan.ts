import { Temporal } from "temporal-polyfill";

const minute = 60_000;
const buffer = 48 * 60 * minute;
const minimum = 30 * minute;

export interface Preferences {
  timezone: string;
  studyStart: string;
  studyEnd: string;
  days: number[];
  blockMinutes: number;
  dailyMinutes: number;
}

export interface Assignment {
  assignmentId: string;
  title: string;
  dueAt: Date;
  unlockAt: Date | null;
  estimatedHours: number | null;
  exam: boolean;
}

export type Interval = { start: number; end: number };
export type Block = Interval & {
  id: string;
  assignmentId: string | null;
  planned: boolean;
  completed: boolean;
};

export function describeAssignment({ assignmentId, title, dueAt, exam }: Assignment) {
  return { assignmentId, title, dueAt: dueAt.toISOString(), exam };
}

export type Shortfall = ReturnType<typeof describeAssignment> & { missingMinutes: number };

export function subtract(free: Interval[], taken: Interval): Interval[] {
  return free.flatMap(({ start, end }) => {
    if (taken.end <= start || taken.start >= end) return [{ start, end }];
    const parts: Interval[] = [];
    if (start < taken.start) parts.push({ start, end: taken.start });
    if (end > taken.end) parts.push({ start: taken.end, end });
    return parts;
  });
}

export function totalLength(intervals: Interval[]): number {
  return intervals.reduce((total, { start, end }) => total + end - start, 0);
}

export function studyWindows(prefs: Preferences, date: Temporal.PlainDate): Interval[] {
  return studyWindowsByOffset(
    date, prefs, date.toZonedDateTime(prefs.timezone), date.add({ days: 1 }).toZonedDateTime(prefs.timezone),
  );
}

function studyWindowsByOffset(
  date: Temporal.PlainDate,
  prefs: Preferences,
  midnight: Temporal.ZonedDateTime,
  next: Temporal.ZonedDateTime,
) {
  if (!prefs.days.includes(date.dayOfWeek % 7)) return [];
  const wallTime = (time: string) =>
    date.toZonedDateTime({ timeZone: "UTC", plainTime: time }).epochMilliseconds;
  const start = wallTime(prefs.studyStart);
  const end = wallTime(prefs.studyEnd);
  const windows: Interval[] = [];
  let cursor = midnight;
  while (cursor.epochMilliseconds < next.epochMilliseconds) {
    const until = cursor.offsetNanoseconds === next.offsetNanoseconds
      ? next
      : cursor.getTimeZoneTransition("next") ?? next;
    const offset = cursor.offsetNanoseconds / 1_000_000;
    const from = Math.max(cursor.epochMilliseconds, start - offset);
    const to = Math.min(until.epochMilliseconds, end - offset);
    if (from < to) {
      const previous = windows.at(-1);
      if (previous?.end === from) previous.end = to;
      else windows.push({ start: from, end: to });
    }
    cursor = until;
  }
  return windows;
}

export function planStudy(
  prefs: Preferences,
  assignments: Assignment[],
  blocks: Block[],
  busy: Interval[],
  now: number,
  focus: (Interval & { assignmentId: string })[] = [],
) {
  const remove = new Set<string>();
  const add: (Interval & { assignmentId: string })[] = [];
  const shortfalls: Shortfall[] = [];
  const needsEstimate: ReturnType<typeof describeAssignment>[] = [];
  const fixed: Block[] = [];
  const credited = new Map<string, number>();
  const movable = new Map<string, Block[]>();
  for (const block of blocks) {
    const id = block.assignmentId;
    const ongoing = block.start < now && block.end > now;
    if (block.planned && !block.completed && !ongoing) {
      remove.add(block.id);
      if (id && block.start >= now) {
        const list = movable.get(id) ?? [];
        list.push(block);
        movable.set(id, list);
      }
    } else {
      fixed.push(block);
      if (id && (block.completed || block.end > now))
        credited.set(id, (credited.get(id) ?? 0) + block.end - block.start);
    }
  }

  // focus time counts once: not again inside a counted block or another session
  for (const [index, session] of focus.entries()) {
    const id = session.assignmentId;
    const counted = [
      ...focus.slice(0, index),
      ...fixed.filter((block) => block.completed || block.end > now),
    ].filter((other) => other.assignmentId === id);
    const extra = totalLength(counted.reduce(subtract, [session]));
    if (extra >= 5 * minute) credited.set(id, (credited.get(id) ?? 0) + extra);
  }

  const localDate = (ms: number) =>
    Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(prefs.timezone).toPlainDate();
  const days = new Map<string, { free: Interval[]; capacity: number }>();
  function dayFor(date: Temporal.PlainDate) {
    const key = date.toString();
    const cached = days.get(key);
    if (cached) return cached;
    const midnight = date.toZonedDateTime(prefs.timezone);
    const next = date.add({ days: 1 }).toZonedDateTime(prefs.timezone);
    let free = studyWindowsByOffset(date, prefs, midnight, next);
    let capacity = prefs.dailyMinutes * minute;
    for (const block of fixed) {
      const overlap = Math.min(next.epochMilliseconds, block.end) -
        Math.max(midnight.epochMilliseconds, block.start);
      if (overlap > 0) {
        capacity -= overlap;
        free = subtract(free, block);
      }
    }
    for (const event of busy) {
      if (event.end > midnight.epochMilliseconds && event.start < next.epochMilliseconds)
        free = subtract(free, event);
    }
    const day = { free, capacity };
    days.set(key, day);
    return day;
  }

  const candidates = assignments.filter(a => a.dueAt.getTime() > now).sort((a, b) =>
    a.dueAt.getTime() - b.dueAt.getTime() || a.assignmentId.localeCompare(b.assignmentId),
  );
  const pending: { assignment: Assignment; earliest: number; due: number; remaining: number }[] = [];
  const size = prefs.blockMinutes * minute;
  for (const assignment of candidates) {
    const { assignmentId, estimatedHours, unlockAt, dueAt } = assignment;
    if (estimatedHours === null) {
      needsEstimate.push(describeAssignment(assignment));
      continue;
    }
    const earliest = Math.max(now, unlockAt?.getTime() ?? now);
    const due = dueAt.getTime();
    const credit = credited.get(assignmentId) ?? 0;
    let remaining = Math.ceil((Math.round(estimatedHours * 60 * minute) - credit) / minute) * minute;
    const existing = movable.get(assignmentId) ?? [];
    for (const block of existing.sort((a, b) => b.start - a.start || a.id.localeCompare(b.id))) {
      const duration = block.end - block.start;
      if (block.start < earliest || block.end > due || duration > Math.min(size, remaining)) continue;
      const day = dayFor(localDate(block.start));
      if (duration > day.capacity) continue;
      if (!day.free.some(slot => slot.start <= block.start && slot.end >= block.end)) continue;
      day.free = subtract(day.free, block);
      day.capacity -= duration;
      remaining -= duration;
      remove.delete(block.id);
    }
    if (remaining > 0) pending.push({ assignment, earliest, due, remaining });
  }

  for (const { assignment, earliest, due, remaining } of pending) {
    let left = remaining;
    function fillBackwards(deadline: number) {
      if (left <= 0 || deadline <= earliest || !prefs.days.length) return;
      const first = localDate(earliest);
      for (
        let date = localDate(deadline);
        left > 0 && Temporal.PlainDate.compare(date, first) >= 0;
        date = date.subtract({ days: 1 })
      ) {
        const day = dayFor(date);
        for (const slot of day.free.slice().reverse()) {
          const start = Math.ceil(Math.max(earliest, slot.start) / minute) * minute;
          let end = Math.floor(Math.min(deadline, slot.end) / minute) * minute;
          while (left > 0 && end > start && day.capacity >= minute) {
            const available = Math.floor(day.capacity / minute) * minute;
            let duration = Math.min(left, size, end - start, available);
            if (duration < Math.min(left, minimum)) break;
            const fitsHere = Math.min(end - start, available) >= left;
            if (fitsHere && left > size && left - size < minimum && left >= 2 * minimum) {
              duration = left - minimum;
            }
            const block = { assignmentId: assignment.assignmentId, start: end - duration, end };
            add.push(block);
            day.free = subtract(day.free, block);
            day.capacity -= duration;
            left -= duration;
            end = block.start;
          }
        }
      }
    }
    fillBackwards(due - buffer);
    fillBackwards(due);
    // a previously skipped gap can now take the whole remainder
    if (remaining >= minimum && left > 0 && left < minimum) fillBackwards(due);
    if (left > 0) shortfalls.push({ ...describeAssignment(assignment), missingMinutes: left / minute });
  }
  return { add, remove: [...remove], shortfalls, needsEstimate };
}
