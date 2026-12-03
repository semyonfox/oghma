export type AchievementCategory =
  | "streak"
  | "reviews"
  | "canvas"
  | "generation"
  | "planning"
  | "pomodoro";

export interface AchievementDefinition {
  id: string;
  category: AchievementCategory;
  threshold: number;
  nameKey: string;
  reward?: { key: string };
}

export const STREAK_MILESTONES = [7, 14, 30, 60, 90, 180, 365] as const;

export const ACHIEVEMENTS: readonly AchievementDefinition[] = [
  ...STREAK_MILESTONES.map<AchievementDefinition>((threshold) => ({
    id: `streak-${threshold}`,
    category: "streak",
    threshold,
    nameKey: "achievements.streak",
  })),
  { id: "reviews-10", category: "reviews", threshold: 10, nameKey: "achievements.reviews" },
  { id: "reviews-100", category: "reviews", threshold: 100, nameKey: "achievements.reviews" },
  { id: "reviews-500", category: "reviews", threshold: 500, nameKey: "achievements.reviews" },
  { id: "canvas-first", category: "canvas", threshold: 1, nameKey: "achievements.first_canvas" },
  { id: "generation-first", category: "generation", threshold: 1, nameKey: "achievements.first_deck" },
  { id: "planning-1", category: "planning", threshold: 1, nameKey: "achievements.first_block" },
  { id: "planning-5", category: "planning", threshold: 5, nameKey: "achievements.blocks" },
  { id: "planning-20", category: "planning", threshold: 20, nameKey: "achievements.blocks" },
  { id: "pomodoro-1", category: "pomodoro", threshold: 1, nameKey: "achievements.first_pomodoro" },
  { id: "pomodoro-5", category: "pomodoro", threshold: 5, nameKey: "achievements.pomodoros" },
  { id: "pomodoro-25", category: "pomodoro", threshold: 25, nameKey: "achievements.pomodoros" },
];

export const achievementsById = new Map(ACHIEVEMENTS.map((definition) => [definition.id, definition]));
