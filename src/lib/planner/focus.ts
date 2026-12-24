import type postgres from "postgres";
import { creditedFocusMinutes } from "@/lib/calendar/pomodoro";
import { subtract, totalLength, type Interval } from "./plan";

interface FocusRow {
  assignment_id: string;
  started_at: Date;
  ended_at: Date;
  duration_mins: number;
}

export type Focus = Interval & { assignmentId: string };

// the calendar counts 25 minutes of focus and its break as a 30 minute slot
const WITH_BREAK = 30 / 25;
const MOSTLY_COVERED = 0.9;

export async function loadFocus(
  tx: postgres.TransactionSql,
  userId: string,
  assignmentIds: string[],
): Promise<Focus[]> {
  if (!assignmentIds.length) return [];
  const rows = await tx<FocusRow[]>`
    SELECT assignment_id, started_at, ended_at, duration_mins
    FROM app.pomodoro_sessions
    WHERE user_id = ${userId}::uuid AND assignment_id = ANY(${assignmentIds}::uuid[])
      AND type = 'focus' AND completed AND ended_at IS NOT NULL
  `;
  return rows.map((row) => {
    const minutes = creditedFocusMinutes(row.started_at, row.ended_at, row.duration_mins);
    const start = row.ended_at.getTime() - minutes * 60_000;
    return { assignmentId: row.assignment_id, start, end: start + minutes * WITH_BREAK * 60_000 };
  });
}

export async function tickFocusedBlocks(
  tx: postgres.TransactionSql,
  userId: string,
  session: FocusRow,
): Promise<void> {
  const blocks = await tx<{ id: string; starts_at: Date; ends_at: Date }[]>`
    SELECT id, starts_at, ends_at FROM app.time_blocks
    WHERE user_id = ${userId}::uuid AND assignment_id = ${session.assignment_id}::uuid
      AND NOT completed
      AND starts_at < ${session.ended_at} AND ends_at > ${session.started_at}
    FOR UPDATE
  `;
  if (!blocks.length) return;
  const focus = await loadFocus(tx, userId, [session.assignment_id]);
  const done = blocks.filter((row) => {
    const block = { start: row.starts_at.getTime(), end: row.ends_at.getTime() };
    const missed = totalLength(focus.reduce(subtract, [block]));
    return missed <= (block.end - block.start) * (1 - MOSTLY_COVERED);
  });
  if (!done.length) return;
  await tx`
    UPDATE app.time_blocks SET completed = true, updated_at = now()
    WHERE user_id = ${userId}::uuid AND id = ANY(${done.map((block) => block.id)}::uuid[])
  `;
}
