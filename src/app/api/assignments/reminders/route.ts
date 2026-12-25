import { NextResponse } from "next/server";
import { withErrorHandler, requireAuth } from "@/lib/api-error";
import sql from "@/database/pgsql";

export const GET = withErrorHandler(async () => {
  const { user_id: ownerId } = await requireAuth();
  const rows = await sql<{ id: string; title: string; dueAt: Date; lockAt: Date | null; checkedAt: Date | null }[]>`
    SELECT id, title, due_at AS "dueAt", lock_at AS "lockAt", canvas_checked_at AS "checkedAt"
    FROM app.assignments a
    WHERE user_id = ${ownerId}::uuid AND source = 'canvas' AND due_at > NOW()
      AND status <> 'done' AND submitted_at IS NULL
      AND NOT app.course_archived(a.user_id, a.canvas_course_id)
    ORDER BY due_at
    LIMIT 50
  `;
  return NextResponse.json(
    {
      ownerId,
      stale: rows.some(({ checkedAt }) => !checkedAt || Date.now() - checkedAt.getTime() > 6 * 3600_000),
      items: rows.filter(({ checkedAt }) => checkedAt),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
});
