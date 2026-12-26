import { NextResponse } from "next/server";
import { withErrorHandler, requireAuth } from "@/lib/api-error";
import { checkRateLimit } from "@/lib/rate-limiter";
import { syncAssignments } from "@/lib/planner/sync";
import { replan } from "@/lib/planner/store";
import logger from "@/lib/logger";

export const POST = withErrorHandler(async () => {
  const user = await requireAuth();
  const limited = await checkRateLimit("assignments-sync", user.user_id);
  if (limited) return limited;

  const result = await syncAssignments(user.user_id);
  if (result.synced) {
    try {
      await replan(user.user_id);
    } catch (error) {
      // Canvas changes are already committed, so keep the sync response successful
      logger.error("study planning failed after assignment sync", { error });
    }
  }
  return NextResponse.json(result);
});
