import sql from "@/database/pgsql";
import type { QuizStreakResult, UserStreak } from "@/lib/quiz/types";
import type postgres from "postgres";
import { STREAK_MILESTONES } from "@/lib/achievements/definitions";
import { DEFAULT_TIME_ZONE, dateKeyInTimeZone } from "./time-zone";

const DAY_MS = 86_400_000;

type StreakRow = Omit<Pick<
  UserStreak,
  | "current_streak"
  | "longest_streak"
  | "last_review_date"
  | "total_review_days"
  | "streak_milestones"
>, "last_review_date"> & {
  last_review_date: string | Date | null;
};

function utcDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function normalizeDateKey(value: string | Date): string {
  if (value instanceof Date) {
    return utcDateKey(value);
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(`${value}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime()) && utcDateKey(parsed) === value) {
      return value;
    }
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new TypeError(`Invalid quiz streak date: ${value}`);
  }
  return utcDateKey(parsed);
}

function daysBetween(from: string, to: string): number {
  return Math.floor(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      DAY_MS,
  );
}

/** The stored streak only resets on the next answer, so a gap past yesterday reads as broken. */
export function visibleCurrentStreak(
  row: { current_streak: number; last_review_date: string | null },
  timeZone: string,
  now = new Date(),
): number {
  if (row.last_review_date === null) return 0;
  const gap = daysBetween(normalizeDateKey(row.last_review_date), dateKeyInTimeZone(now, timeZone));
  return gap <= 1 ? row.current_streak : 0;
}

/**
 * Advances a user's quiz streak at most once per calendar day in the student's
 * time zone. Day keys are plain dates, so DST transitions never shorten or
 * stretch the gap between two days. The transaction and row lock make
 * concurrent answer submissions safe.
 */
export async function advanceQuizStreak(
  userId: string,
  date = new Date(),
  timeZone = DEFAULT_TIME_ZONE,
): Promise<QuizStreakResult> {
  const today = dateKeyInTimeZone(date, timeZone);

  return sql.begin(async (tx: postgres.TransactionSql) => {
    const inserted = await tx<Array<{ current_streak: number }>>`
      INSERT INTO app.user_streaks (
        user_id, current_streak, longest_streak, last_review_date,
        total_review_days, streak_milestones
      )
      VALUES (${userId}::uuid, 1, 1, ${today}::date, 1, '[]'::jsonb)
      ON CONFLICT (user_id) DO NOTHING
      RETURNING current_streak
    `;

    if (inserted.length > 0) {
      return { advanced: true, current_streak: 1, newMilestone: null };
    }

    const [existing] = await tx<StreakRow[]>`
      SELECT current_streak, longest_streak, last_review_date,
             total_review_days, streak_milestones
      FROM app.user_streaks
      WHERE user_id = ${userId}::uuid
      FOR UPDATE
    `;

    const lastReviewDate = existing.last_review_date
      ? normalizeDateKey(existing.last_review_date)
      : null;

    // a zone change can make "today" fall before the stored day; treat that as
    // already counted instead of resetting the streak
    if (lastReviewDate && today <= lastReviewDate) {
      return {
        advanced: false,
        current_streak: existing.current_streak,
        newMilestone: null,
      };
    }

    const newStreak =
      lastReviewDate &&
      daysBetween(lastReviewDate, today) === 1
        ? existing.current_streak + 1
        : 1;
    const reachedDays = new Set(
      existing.streak_milestones.map((milestone) => milestone.days),
    );
    const newlyReached = STREAK_MILESTONES.filter(
      (milestone) => newStreak >= milestone && !reachedDays.has(milestone),
    );
    const reachedAt = date.toISOString();
    const milestones = [
      ...existing.streak_milestones,
      ...newlyReached.map((days) => ({ days, reached_at: reachedAt })),
    ];

    await tx`
      UPDATE app.user_streaks
      SET current_streak = ${newStreak},
          longest_streak = ${Math.max(newStreak, existing.longest_streak)},
          last_review_date = ${today}::date,
          total_review_days = ${existing.total_review_days + 1},
          streak_milestones = ${JSON.stringify(milestones)}::text::jsonb,
          updated_at = now()
      WHERE user_id = ${userId}::uuid
    `;

    return {
      advanced: true,
      current_streak: newStreak,
      newMilestone: newlyReached.at(-1) ?? null,
    };
  });
}
