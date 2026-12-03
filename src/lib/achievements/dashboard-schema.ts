import { z } from "zod";

export const achievementDashboardSchema = z.object({
  earned: z.array(z.string()),
  next: z.array(z.object({ id: z.string(), count: z.number().int().nonnegative() })),
  newlyEarned: z.array(z.string()),
});

export type AchievementDashboard = z.infer<typeof achievementDashboardSchema>;
