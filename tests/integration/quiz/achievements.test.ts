import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import sql from "@/database/pgsql";
import {
  awardAchievements,
  evaluateAchievements,
  loadAchievementDashboard,
} from "@/lib/achievements/engine";
import { requireE2EDatabaseUrl } from "../helpers/env";

const fixture = postgres(requireE2EDatabaseUrl(), { max: 1 });
let userId: string;

beforeEach(async () => {
  userId = randomUUID();
  await fixture`
    INSERT INTO app.login (user_id, email, hashed_password, email_verified, is_active)
    VALUES (${userId}::uuid, ${`achievements-${userId}@example.test`}, 'unused', true, true)
  `;
});

afterEach(async () => {
  await fixture`DELETE FROM app.quiz_reviews WHERE user_id = ${userId}::uuid`;
  await fixture`DELETE FROM app.canvas_imports WHERE user_id = ${userId}::uuid`;
  await fixture`DELETE FROM app.canvas_import_jobs WHERE user_id = ${userId}::uuid`;
  await fixture`DELETE FROM app.login WHERE user_id = ${userId}::uuid`;
});

afterAll(async () => { await Promise.all([fixture.end(), sql.end()]); });

describe("study achievements", () => {
  it("writes one award and one earned reward across concurrent retries, and cascades account deletion", async () => {
    const award = { id: "fixture-reward", reward: { key: "test-reward" } };
    await Promise.all([
      awardAchievements(userId, [award], true),
      awardAchievements(userId, [award], true),
    ]);

    expect(await fixture`
      SELECT achievement_id FROM app.user_achievements WHERE user_id = ${userId}::uuid
    `).toEqual([{ achievement_id: award.id }]);
    expect(await fixture`
      SELECT achievement_id, reward_key, status FROM app.achievement_rewards WHERE user_id = ${userId}::uuid
    `).toEqual([{ achievement_id: award.id, reward_key: award.reward.key, status: "earned" }]);

    await fixture`DELETE FROM app.login WHERE user_id = ${userId}::uuid`;
    expect(await fixture`
      SELECT achievement_id FROM app.user_achievements WHERE user_id = ${userId}::uuid
    `).toHaveLength(0);
    expect(await fixture`
      SELECT achievement_id FROM app.achievement_rewards WHERE user_id = ${userId}::uuid
    `).toHaveLength(0);
  });

  it("backfills existing activity silently and reports the next unfinished tiers", async () => {
    const noteId = randomUUID();
    await fixture`
      INSERT INTO app.notes (note_id, user_id, title, content, is_folder)
      VALUES (${noteId}::uuid, ${userId}::uuid, 'Fixture', 'Study notes', false)
    `;
    const [{ id: questionId }] = await fixture<{ id: string }[]>`
      INSERT INTO app.quiz_questions (user_id, note_id, origin, question_type, bloom_level, question_text, correct_answer)
      VALUES (${userId}::uuid, ${noteId}::uuid, 'section', 'fill_in', 1, 'Front', 'Back')
      RETURNING id
    `;
    const [{ id: cardId }] = await fixture<{ id: string }[]>`
      INSERT INTO app.quiz_cards (user_id, question_id)
      VALUES (${userId}::uuid, ${questionId}::uuid) RETURNING id
    `;
    await fixture`
      INSERT INTO app.quiz_reviews (user_id, card_id, question_id, rating, was_correct)
      SELECT ${userId}::uuid, ${cardId}::uuid, ${questionId}::uuid, 3, true FROM generate_series(1, 11)
    `;
    await fixture`
      INSERT INTO app.user_streaks (user_id, current_streak, longest_streak, last_review_date, streak_milestones)
      VALUES (${userId}::uuid, 7, 14, '2026-01-08', '[{"days":7,"reached_at":"2026-01-08T17:00:00Z"}]')
    `;
    await fixture`
      INSERT INTO app.canvas_import_jobs (user_id, type, status, result_summary)
      VALUES (${userId}::uuid, 'canvas', 'complete', '{"imported":1}')
    `;
    await fixture`
      INSERT INTO app.time_blocks (user_id, starts_at, ends_at)
      VALUES (${userId}::uuid, now(), now() + interval '30 minutes')
    `;
    await fixture`
      INSERT INTO app.pomodoro_sessions (user_id, started_at, ended_at, type, completed)
      VALUES (${userId}::uuid, now(), now(), 'focus', true),
             (${userId}::uuid, now(), now(), 'short_break', true),
             (${userId}::uuid, now(), now(), 'focus', false)
    `;

    const dashboard = await loadAchievementDashboard(userId, "Europe/Dublin");
    expect(dashboard).toEqual({
      earned: ["streak-7", "streak-14", "reviews-10", "canvas-first", "generation-first", "planning-1", "pomodoro-1"],
      next: [
        { id: "streak-30", count: 0 },
        { id: "reviews-100", count: 11 },
        { id: "planning-5", count: 1 },
        { id: "pomodoro-5", count: 1 },
      ],
      newlyEarned: [],
    });
    const [streak] = await fixture<{ earned_at: Date }[]>`
      SELECT earned_at FROM app.user_achievements
      WHERE user_id = ${userId}::uuid AND achievement_id = 'streak-7'
    `;
    expect(streak.earned_at.toISOString()).toBe("2026-01-08T17:00:00.000Z");
    expect(await loadAchievementDashboard(userId, "Europe/Dublin")).toEqual(dashboard);
  });

  it("announces a Canvas award once and ignores completed jobs with no imported files", async () => {
    const [{ id: jobId }] = await fixture<{ id: string }[]>`
      INSERT INTO app.canvas_import_jobs (user_id, type, status)
      VALUES (${userId}::uuid, 'canvas', 'complete') RETURNING id
    `;
    await expect(loadAchievementDashboard(userId, "UTC")).resolves.toMatchObject({ earned: [] });

    await fixture`
      INSERT INTO app.canvas_imports (user_id, job_id, canvas_file_id, status)
      VALUES (${userId}::uuid, ${jobId}::uuid, 1, 'complete')
    `;
    await evaluateAchievements(userId, "canvas");
    const dashboards = await Promise.all([
      loadAchievementDashboard(userId, "UTC"),
      loadAchievementDashboard(userId, "UTC"),
    ]);
    expect(dashboards.map(({ earned }) => earned)).toEqual([["canvas-first"], ["canvas-first"]]);
    expect(dashboards.flatMap(({ newlyEarned }) => newlyEarned)).toEqual(["canvas-first"]);
  });
});
