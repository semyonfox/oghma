import { isDeepStrictEqual } from "node:util";
import type postgres from "postgres";
import { Temporal } from "temporal-polyfill";
import sql from "@/database/pgsql";
import { pomodoroCountForRange } from "@/lib/calendar/time-blocks";
import { encrypt } from "@/lib/crypto";
import type { StudyPlanInput } from "@/lib/validations/schemas";
import { expandBusyCalendar, readBusyCalendar } from "./busy";
import { loadFocus } from "./focus";
import { visibleBlocks } from "./visible-blocks";
import { describeAssignment, planStudy, studyWindows, subtract, type Assignment, type Interval, type Preferences, type Shortfall } from "./plan";

interface StoredPlan extends Preferences {
  enabled: boolean;
  encrypted: string | null;
  busyError: boolean;
  plannedAt: Date | null;
  shortfalls: Shortfall[];
}

const defaults: StoredPlan = {
  enabled: false,
  timezone: "Europe/Dublin",
  studyStart: "10:00",
  studyEnd: "18:00",
  days: [1, 2, 3, 4, 5],
  blockMinutes: 60,
  dailyMinutes: 180,
  encrypted: null,
  busyError: false,
  plannedAt: null,
  shortfalls: [],
};

async function loadPlan(tx: postgres.TransactionSql, userId: string): Promise<StoredPlan> {
  const [row] = await tx<StoredPlan[]>`
    SELECT enabled, timezone, left(study_start::text, 5) AS "studyStart",
           left(study_end::text, 5) AS "studyEnd", days, block_minutes AS "blockMinutes",
           daily_minutes AS "dailyMinutes", busy_calendar_url AS encrypted,
           busy_error AS "busyError", planned_at AS "plannedAt", shortfalls
    FROM app.study_plans WHERE user_id = ${userId}::uuid
  `;
  return row ?? defaults;
}

async function loadAssignments(tx: postgres.TransactionSql, userId: string) {
  return tx<Assignment[]>`
    SELECT id AS "assignmentId", title, due_at AS "dueAt",
           -- a locked assignment can't be started, but a quiz is revised for before it opens
           CASE WHEN assignment_type IS DISTINCT FROM 'quiz' THEN unlock_at END AS "unlockAt",
           estimated_hours AS "estimatedHours", false AS exam
    FROM app.assignments a
    WHERE user_id = ${userId}::uuid AND due_at > statement_timestamp()
      AND status <> 'done' AND submitted_at IS NULL
      AND NOT app.course_archived(a.user_id, a.canvas_course_id)
    UNION ALL
    -- revision for an exam is planned like work that is due when the exam starts
    SELECT id, name, exam_at, NULL::timestamptz, estimated_hours, true
    FROM app.study_exams e
    WHERE user_id = ${userId}::uuid AND exam_at > statement_timestamp()
      AND NOT app.course_archived(e.user_id, e.canvas_course_id)
    ORDER BY "dueAt", "assignmentId"
  `;
}

function publicPlan(plan: StoredPlan, assignments: Assignment[]) {
  return {
    enabled: plan.enabled,
    timezone: plan.timezone,
    studyStart: plan.studyStart,
    studyEnd: plan.studyEnd,
    days: plan.days,
    blockMinutes: plan.blockMinutes,
    dailyMinutes: plan.dailyMinutes,
    hasBusyCalendar: plan.encrypted !== null,
    busyError: plan.busyError,
    plannedAt: plan.plannedAt?.toISOString() ?? null,
    shortfalls: plan.shortfalls,
    needsEstimate: assignments.filter(a => a.estimatedHours === null).map(describeAssignment),
  };
}

export function getStudyPlan(userId: string) {
  return sql.begin(async tx => publicPlan(await loadPlan(tx, userId), await loadAssignments(tx, userId)));
}

export async function getFreeTime(userId: string, from: Date, to: Date) {
  const plan = await sql.begin(tx => loadPlan(tx, userId));
  let busy: Interval[] = [];
  let busyCalendarFailed = false;
  if (plan.encrypted) {
    try {
      const calendar = await readBusyCalendar(plan.encrypted, userId, plan.timezone);
      if (!calendar) throw new Error("Unreadable calendar");
      busy = expandBusyCalendar(calendar, from, to);
    } catch {
      busyCalendarFailed = true;
    }
  }
  const blocks = await sql<{ starts_at: Date; ends_at: Date }[]>`
    SELECT tb.starts_at, tb.ends_at FROM app.time_blocks tb
    LEFT JOIN app.assignments a ON a.id = tb.assignment_id AND a.user_id = tb.user_id
    WHERE tb.user_id = ${userId}::uuid AND tb.starts_at < ${to} AND tb.ends_at > ${from}
      AND ${visibleBlocks()}
  `;
  const taken = [...busy, ...blocks.map(b => ({ start: b.starts_at.getTime(), end: b.ends_at.getTime() }))];
  const local = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(plan.timezone);
  const free: { start: string; end: string }[] = [];
  const last = local(to.getTime()).toPlainDate();
  for (let day = local(from.getTime()).toPlainDate(); Temporal.PlainDate.compare(day, last) <= 0; day = day.add({ days: 1 })) {
    for (const slot of taken.reduce(subtract, studyWindows(plan, day))) {
      const start = Math.max(slot.start, from.getTime());
      const end = Math.min(slot.end, to.getTime());
      if (end - start < 30 * 60_000) continue;
      const show = (ms: number) => local(ms).toString({ timeZoneName: "never", smallestUnit: "minute" });
      free.push({ start: show(start), end: show(end) });
    }
  }
  return { free, blockMinutes: plan.blockMinutes, dailyMinutes: plan.dailyMinutes, ...(busyCalendarFailed && { busyCalendarFailed }) };
}

async function saveSettings(tx: postgres.TransactionSql, userId: string, input: StudyPlanInput) {
  const encrypted = input.busyCalendarUrl ? encrypt(input.busyCalendarUrl, userId) : null;
  await tx`
    INSERT INTO app.study_plans AS p (
      user_id, enabled, timezone, study_start, study_end, days, block_minutes, daily_minutes, busy_calendar_url
    ) VALUES (
      ${userId}::uuid, ${input.enabled}, ${input.timezone}, ${input.studyStart}, ${input.studyEnd},
      ${input.days}::integer[], ${input.blockMinutes}, ${input.dailyMinutes}, ${encrypted}
    )
    ON CONFLICT (user_id) DO UPDATE SET
      enabled = EXCLUDED.enabled, timezone = EXCLUDED.timezone,
      study_start = EXCLUDED.study_start, study_end = EXCLUDED.study_end, days = EXCLUDED.days,
      block_minutes = EXCLUDED.block_minutes, daily_minutes = EXCLUDED.daily_minutes,
      busy_calendar_url = CASE WHEN ${input.busyCalendarUrl === undefined}
        THEN p.busy_calendar_url ELSE EXCLUDED.busy_calendar_url END,
      busy_error = EXCLUDED.enabled AND p.busy_error,
      shortfalls = CASE WHEN EXCLUDED.enabled THEN p.shortfalls ELSE '[]'::jsonb END,
      planned_at = CASE WHEN EXCLUDED.enabled THEN p.planned_at END
  `;
  if (!input.enabled) {
    await tx`
      DELETE FROM app.time_blocks
      WHERE user_id = ${userId}::uuid AND planned AND NOT completed AND starts_at >= clock_timestamp()
    `;
  }
}

type StoredBlock = {
  id: string;
  assignment_id: string | null;
  starts_at: Date;
  ends_at: Date;
  completed: boolean;
  planned: boolean;
};

async function lockPlan(tx: postgres.TransactionSql, userId: string) {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${"study-plan:" + userId}, 0))`;
}

export async function replan(userId: string, input?: StudyPlanInput) {
  const snapshot = await sql.begin(async tx => {
    await lockPlan(tx, userId);
    if (input) await saveSettings(tx, userId, input);
    return loadPlan(tx, userId);
  });

  const calendar = snapshot.enabled && snapshot.encrypted !== null
    ? await readBusyCalendar(snapshot.encrypted, userId, snapshot.timezone)
    : undefined;

  return sql.begin(async tx => {
    await lockPlan(tx, userId);
    const plan = await loadPlan(tx, userId);
    const assignments = await loadAssignments(tx, userId);
    // a newer save or replan can finish while the calendar is downloading
    if (!plan.enabled || !isDeepStrictEqual(plan, snapshot)) return publicPlan(plan, assignments);

    const from = new Date();
    const last = assignments.findLast(a => a.estimatedHours !== null);
    const to = last?.dueAt ?? new Date(from.getTime() + 86_400_000);
    let busy: Interval[];
    try {
      if (calendar === null) throw new Error("Unreadable calendar");
      busy = calendar ? expandBusyCalendar(calendar, from, to) : [];
    } catch {
      await tx`UPDATE app.study_plans SET busy_error = true WHERE user_id = ${userId}::uuid`;
      return publicPlan({ ...plan, busyError: true }, assignments);
    }

    const rows = await tx<StoredBlock[]>`
      SELECT id, COALESCE(assignment_id, exam_id) AS assignment_id, starts_at, ends_at, planned, completed
      FROM app.time_blocks
      WHERE user_id = ${userId}::uuid
        AND (planned OR completed OR ends_at > date_trunc('day', ${from}::timestamptz, ${plan.timezone}))
      FOR UPDATE
    `;
    const focus = await loadFocus(tx, userId, assignments.map(a => a.assignmentId));
    const now = new Date();
    const blocks = rows.map(row => ({
      id: row.id,
      assignmentId: row.assignment_id,
      start: row.starts_at.getTime(),
      end: row.ends_at.getTime(),
      planned: row.planned,
      completed: row.completed,
    }));
    const { add, remove, shortfalls } = planStudy(plan, assignments, blocks, busy, now.getTime(), focus);
    if (remove.length) {
      await tx`
        DELETE FROM app.time_blocks
        WHERE user_id = ${userId}::uuid AND planned AND NOT completed AND id = ANY(${remove}::uuid[])
      `;
    }
    if (add.length) {
      const exams = new Set(assignments.filter(a => a.exam).map(a => a.assignmentId));
      const inserts = add.map(block => {
        const exam = exams.has(block.assignmentId);
        const starts_at = new Date(block.start);
        const ends_at = new Date(block.end);
        return {
          user_id: userId, assignment_id: exam ? null : block.assignmentId,
          exam_id: exam ? block.assignmentId : null, starts_at, ends_at,
          planned: true, pomodoro_count: pomodoroCountForRange(starts_at, ends_at),
        };
      });
      for (let i = 0; i < inserts.length; i += 1000) {
        await tx`INSERT INTO app.time_blocks ${tx(inserts.slice(i, i + 1000))}`;
      }
    }
    await tx`
      UPDATE app.study_plans SET busy_error = false, planned_at = ${now},
        shortfalls = ${tx.json(shortfalls)}
      WHERE user_id = ${userId}::uuid
    `;
    return publicPlan({ ...plan, busyError: false, plannedAt: now, shortfalls }, assignments);
  });
}
