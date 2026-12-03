import sql from "@/database/pgsql";
import logger from "@/lib/logger";
import { dateKeyInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/quiz/time-zone";
import type { UserStreak } from "@/lib/quiz/types";
import { ACHIEVEMENTS, type AchievementCategory, type AchievementDefinition } from "./definitions";
import type { AchievementDashboard } from "./dashboard-schema";

type Award = Pick<AchievementDefinition, "id" | "reward"> & { earnedAt?: string };
type Progress = { count: number; streak?: UserStreak["streak_milestones"]; current?: number };
type ProgressReader = (userId: string, limit: number, timeZone: string) => Promise<Progress>;
type CountRow = { count: number };

const progressReaders = {
  async streak(userId, _limit, timeZone) {
    const [row] = await sql<Pick<UserStreak,
      "current_streak" | "longest_streak" | "last_review_date" | "streak_milestones"
    >[]>`
      SELECT current_streak, longest_streak, last_review_date::text, streak_milestones
      FROM app.user_streaks WHERE user_id = ${userId}::uuid
    `;
    if (!row) return { count: 0 };
    const today = dateKeyInTimeZone(new Date(), timeZone);
    const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
    const active = row.last_review_date !== null && row.last_review_date >= yesterday;
    const streak = row.streak_milestones;
    return {
      count: Math.max(row.longest_streak, ...streak.map(({ days }) => days)),
      current: active ? row.current_streak : 0,
      streak,
    };
  },
  async reviews(userId, limit) {
    const [row] = await sql<CountRow[]>`
      SELECT count(*)::int AS count FROM (
        SELECT 1 FROM app.quiz_reviews WHERE user_id = ${userId}::uuid LIMIT ${limit}
      ) reviews
    `;
    return row;
  },
  async canvas(userId) {
    const [row] = await sql<CountRow[]>`
      SELECT EXISTS (
        SELECT 1 FROM app.canvas_import_jobs j
        WHERE j.user_id = ${userId}::uuid AND j.type = 'canvas' AND j.status = 'complete'
          AND ((jsonb_typeof(j.result_summary->'imported') = 'number'
            AND j.result_summary->'imported' > '0'::jsonb) OR EXISTS (
            SELECT 1 FROM app.canvas_imports i
            WHERE i.job_id = j.id AND i.user_id = j.user_id AND i.status = 'complete'
          ))
      )::int AS count
    `;
    return row;
  },
  async generation(userId) {
    const [row] = await sql<CountRow[]>`
      SELECT EXISTS (
        SELECT 1 FROM app.quiz_questions q
        JOIN app.quiz_cards c ON c.question_id = q.id AND c.user_id = q.user_id
        WHERE q.user_id = ${userId}::uuid AND q.origin IN ('generated', 'section')
      )::int AS count
    `;
    return row;
  },
  async planning(userId, limit) {
    const [row] = await sql<CountRow[]>`
      SELECT count(*)::int AS count FROM (
        SELECT 1 FROM app.time_blocks WHERE user_id = ${userId}::uuid LIMIT ${limit}
      ) blocks
    `;
    return row;
  },
  async pomodoro(userId, limit) {
    const [row] = await sql<CountRow[]>`
      SELECT count(*)::int AS count FROM (
        SELECT 1 FROM app.pomodoro_sessions
        WHERE user_id = ${userId}::uuid AND type = 'focus' AND completed AND ended_at IS NOT NULL
        LIMIT ${limit}
      ) sessions
    `;
    return row;
  },
} satisfies Record<AchievementCategory, ProgressReader>;

const categories = [...new Set(ACHIEVEMENTS.map(({ category }) => category))];

async function evaluateCategory(userId: string, category: AchievementCategory, timeZone: string) {
  const definitions = ACHIEVEMENTS.filter((definition) => definition.category === category);
  const limit = Math.max(...definitions.map(({ threshold }) => threshold));
  const progress: Progress = await progressReaders[category](userId, limit, timeZone);
  const awards: Award[] = definitions
    .filter(({ threshold }) => progress.count >= threshold)
    .map((definition) => ({
      ...definition,
      earnedAt: progress.streak?.find(({ days }) => days === definition.threshold)?.reached_at,
    }));
  return { definitions, count: progress.current ?? progress.count, awards };
}

export async function awardAchievements(userId: string, awards: Award[], announce: boolean): Promise<void> {
  if (awards.length === 0) return;
  const candidates = awards.map(({ id, earnedAt, reward }) => ({
    id,
    earned_at: earnedAt,
    reward_key: reward?.key,
  }));

  // one statement commits the award and its ledger entry together
  await sql`
    WITH candidates AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(candidates)}::text::jsonb)
        AS candidate(id text, earned_at timestamptz, reward_key text)
    ), awarded AS (
      INSERT INTO app.user_achievements (user_id, achievement_id, earned_at, announced_at)
      SELECT ${userId}::uuid, c.id, COALESCE(c.earned_at, now()),
        CASE WHEN ${announce}::boolean THEN NULL ELSE now() END
      FROM candidates c
      WHERE NOT EXISTS (
        SELECT 1 FROM app.user_achievements a
        WHERE a.user_id = ${userId}::uuid AND a.achievement_id = c.id
      )
      ORDER BY c.id
      ON CONFLICT (user_id, achievement_id) DO NOTHING
      RETURNING user_id, achievement_id, earned_at
    )
    INSERT INTO app.achievement_rewards (user_id, achievement_id, reward_key, earned_at)
    SELECT a.user_id, a.achievement_id, c.reward_key, a.earned_at
    FROM awarded a JOIN candidates c ON c.id = a.achievement_id
    WHERE c.reward_key IS NOT NULL
  `;
}

export async function evaluateAchievements(userId: string, category: AchievementCategory): Promise<void> {
  try {
    const { awards } = await evaluateCategory(userId, category, DEFAULT_TIME_ZONE);
    await awardAchievements(userId, awards, true);
  } catch (error) {
    logger.warn("achievement evaluation failed", { category, error });
  }
}

export async function loadAchievementDashboard(userId: string, timeZone: string): Promise<AchievementDashboard> {
  const progress = await Promise.all(categories.map((category) => evaluateCategory(userId, category, timeZone)));
  // historical progress is backfilled without announcing it
  await awardAchievements(userId, progress.flatMap(({ awards }) => awards), false);

  const rows = await sql<{ achievement_id: string; newly_earned: boolean }[]>`
    WITH announced AS (
      UPDATE app.user_achievements SET announced_at = now()
      WHERE user_id = ${userId}::uuid AND announced_at IS NULL
      RETURNING achievement_id
    )
    SELECT a.achievement_id, announced.achievement_id IS NOT NULL AS newly_earned
    FROM app.user_achievements a
    LEFT JOIN announced USING (achievement_id)
    WHERE a.user_id = ${userId}::uuid
  `;
  const earned = new Set(rows.map(({ achievement_id }) => achievement_id));
  const newlyEarned = new Set(rows.filter(({ newly_earned }) => newly_earned).map(({ achievement_id }) => achievement_id));

  return {
    earned: ACHIEVEMENTS.filter(({ id }) => earned.has(id)).map(({ id }) => id),
    next: progress.flatMap(({ definitions, count }) => {
      const next = definitions.find(({ id }) => !earned.has(id));
      return next ? [{ id: next.id, count: Math.min(count, next.threshold) }] : [];
    }),
    newlyEarned: ACHIEVEMENTS.filter(({ id }) => newlyEarned.has(id)).map(({ id }) => id),
  };
}
