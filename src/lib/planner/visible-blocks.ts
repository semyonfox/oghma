import sql from "@/database/pgsql";

/**
 * Leaves out blocks planned for a task that has since been finished, handed in or
 * deleted, or for a deleted exam. The next replan removes them, and unticking the task before then brings
 * them back. Expects app.time_blocks as tb and its assignment left joined as a.
 */
export const visibleBlocks = () => sql`
  NOT (tb.planned AND NOT tb.completed AND tb.exam_id IS NULL
       AND (a.id IS NULL OR a.status = 'done' OR a.submitted_at IS NOT NULL))
`;
