import sql from "@/database/pgsql";

/**
 * The status to show for a task: the stored one goes stale as its due date passes.
 * Expects app.assignments as a. getEffectiveAssignmentStatus is the client side copy.
 */
export const effectiveStatus = () => sql`CASE
  WHEN a.status <> 'done' AND a.due_at IS NOT NULL AND a.due_at < NOW() THEN 'late'
  WHEN a.status = 'late' AND (a.due_at IS NULL OR a.due_at >= NOW()) THEN 'upcoming'
  ELSE a.status
END`;
