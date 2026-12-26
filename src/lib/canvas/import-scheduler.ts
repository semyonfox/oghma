import logger from "@/lib/logger";
import sql from "../../database/pgsql";
import type postgres from "postgres";
import { enqueueCanvasJob } from "../queue.ts";
import { getTraceContext, withoutTrace } from "../trace";

export type ImportServiceClass = "free" | "semester" | "academic_year";

const IMPORT_CLASS_WEIGHTS: Record<ImportServiceClass, number> = {
  free: 1,
  semester: 3,
  academic_year: 5,
};

const STALE_DISPATCH_LEASE = "5 minutes";
const MAX_IN_FLIGHT_DOWNLOADS_PER_USER = 2;
const MAX_PENDING_EXTRACTIONS_PER_USER = 8;

export function chooseWeightedClass(
  current: Partial<Record<ImportServiceClass, number>>,
  eligible: ImportServiceClass[],
): { chosen: ImportServiceClass; next: Record<ImportServiceClass, number> } | null {
  if (eligible.length === 0) return null;
  const next = {
    free: current.free ?? 0,
    semester: current.semester ?? 0,
    academic_year: current.academic_year ?? 0,
  };
  for (const serviceClass of eligible) {
    next[serviceClass] += IMPORT_CLASS_WEIGHTS[serviceClass];
  }
  const chosen = eligible.reduce((best, candidate) =>
    next[candidate] > next[best] ? candidate : best,
  );
  next[chosen] -= eligible.reduce(
    (sum, serviceClass) => sum + IMPORT_CLASS_WEIGHTS[serviceClass],
    0,
  );
  return { chosen, next };
}

interface DispatchRecord {
  id: string;
  job_id: string;
  user_id: string;
}

/**
 * The queue publication happens after the scheduler transaction commits. If
 * the process dies in that small gap, `dispatched_at` must not strand a
 * pending row forever. Releasing only still-pending rows is safe because the
 * consumer compare-and-swaps pending -> downloading before doing any work.
 */
async function recoverStaleCanvasDispatches(limit = 100): Promise<number> {
  const released = await sql`
    WITH candidates AS (
      SELECT ci.id
      FROM app.canvas_imports ci
      JOIN app.canvas_import_jobs cij ON cij.id = ci.job_id
      WHERE ci.status = 'pending'
        AND ci.dispatched_at < NOW() - ${STALE_DISPATCH_LEASE}::interval
        AND cij.type = 'canvas'
        AND cij.status IN ('discovering', 'processing')
      ORDER BY ci.dispatched_at
      LIMIT ${limit}
      FOR UPDATE OF ci SKIP LOCKED
    )
    UPDATE app.canvas_imports ci
    SET dispatched_at = NULL, updated_at = NOW()
    FROM candidates
    WHERE ci.id = candidates.id
    RETURNING ci.id
  `;
  return released.length;
}

/**
 * Releases a bounded number of Canvas files into the provider queue. Classes
 * use smooth weighted round robin; users within a class use least-recently
 * served order. Each user can have two active downloads. New downloads pause
 * while eight files wait for or undergo extraction. Deactivated accounts are
 * never dispatched. The advisory lock makes selection safe across worker replicas.
 */
export async function dispatchFairCanvasFiles(limit = 10): Promise<number> {
  // A waiter owns no OCR work. Once the shared result is ready, or its
  // producing import has stopped, return through normal per-user dispatch.
  await sql`
    UPDATE app.canvas_imports waiting SET status = 'pending', dispatched_at = NULL,
      next_attempt_at = NULL, updated_at = NOW()
    FROM app.canvas_import_jobs job
    WHERE waiting.status = 'pending_cache' AND job.id = waiting.job_id
      AND job.status IN ('discovering', 'processing')
      AND (
        EXISTS (SELECT 1 FROM app.imported_file_cache cache
          WHERE cache.id = waiting.imported_file_cache_id AND cache.status = 'ready' AND cache.replayable)
        OR NOT EXISTS (
          SELECT 1 FROM app.imported_file_cache cache
          JOIN app.canvas_imports owner ON owner.id = cache.owner_import_id AND owner.job_id = cache.owner_job_id
          JOIN app.canvas_import_jobs owner_job ON owner_job.id = owner.job_id
          WHERE cache.id = waiting.imported_file_cache_id
            AND owner_job.status IN ('discovering', 'processing')
            AND owner.status IN ('pending', 'downloading', 'processing', 'pending_extract', 'indexing', 'pending_retry', 'pending_marker')
        )
      )
  `;
  const recovered = await recoverStaleCanvasDispatches();
  if (recovered > 0) {
    logger.warn("stale canvas dispatches recovered");
  }
  const selected = await sql.begin(async (tx: postgres.TransactionSql) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('oghma-import-fair-dispatch'))`;
    const records: DispatchRecord[] = [];

    for (let slot = 0; slot < Math.max(0, limit); slot += 1) {
      const eligibleRows = await tx<{ service_class: ImportServiceClass }[]>`
        SELECT DISTINCT COALESCE(l.import_service_class, 'free') AS service_class
        FROM app.canvas_imports ci
        JOIN app.canvas_import_jobs cij ON cij.id = ci.job_id
        JOIN app.login l ON l.user_id = ci.user_id
          AND l.is_active AND l.deleted_at IS NULL
        WHERE ci.status = 'pending'
          AND ci.dispatched_at IS NULL
          AND (ci.next_attempt_at IS NULL OR ci.next_attempt_at <= NOW())
          AND cij.type = 'canvas'
          AND cij.status IN ('discovering', 'processing')
          AND (
            SELECT COUNT(*) FROM app.canvas_imports active
            WHERE active.user_id = ci.user_id
              AND active.dispatched_at IS NOT NULL
              AND active.status IN ('pending', 'downloading', 'processing')
          ) < ${MAX_IN_FLIGHT_DOWNLOADS_PER_USER}
          AND (
            SELECT COUNT(*) FROM app.canvas_imports downstream
            WHERE downstream.user_id = ci.user_id
              AND downstream.status IN ('pending_extract', 'indexing')
          ) < ${MAX_PENDING_EXTRACTIONS_PER_USER}
      `;
      const eligible = eligibleRows.map((row) => row.service_class);
      if (eligible.length === 0) break;

      const stateRows = await tx<{ service_class: ImportServiceClass; current_weight: number }[]>`
        SELECT service_class, current_weight FROM app.import_scheduler_classes
        FOR UPDATE
      `;
      const state = Object.fromEntries(
        stateRows.map((row) => [
          row.service_class,
          Number(row.current_weight),
        ]),
      );
      const decision = chooseWeightedClass(state, eligible);
      if (!decision) break;

      for (const serviceClass of Object.keys(decision.next) as ImportServiceClass[]) {
        await tx`
          UPDATE app.import_scheduler_classes
          SET current_weight = ${decision.next[serviceClass]}, updated_at = NOW()
          WHERE service_class = ${serviceClass}
        `;
      }

      const [record] = await tx<DispatchRecord[]>`
        SELECT ci.id, ci.job_id, ci.user_id
        FROM app.canvas_imports ci
        JOIN app.canvas_import_jobs cij ON cij.id = ci.job_id
        JOIN app.login l ON l.user_id = ci.user_id
          AND l.is_active AND l.deleted_at IS NULL
        LEFT JOIN app.import_scheduler_users isu ON isu.user_id = ci.user_id
        WHERE ci.status = 'pending'
          AND ci.dispatched_at IS NULL
          AND (ci.next_attempt_at IS NULL OR ci.next_attempt_at <= NOW())
          AND cij.type = 'canvas'
          AND cij.status IN ('discovering', 'processing')
          AND COALESCE(l.import_service_class, 'free') = ${decision.chosen}
          AND (
            SELECT COUNT(*) FROM app.canvas_imports active
            WHERE active.user_id = ci.user_id
              AND active.dispatched_at IS NOT NULL
              AND active.status IN ('pending', 'downloading', 'processing')
          ) < ${MAX_IN_FLIGHT_DOWNLOADS_PER_USER}
          AND (
            SELECT COUNT(*) FROM app.canvas_imports downstream
            WHERE downstream.user_id = ci.user_id
              AND downstream.status IN ('pending_extract', 'indexing')
          ) < ${MAX_PENDING_EXTRACTIONS_PER_USER}
        ORDER BY isu.last_dispatched_at ASC NULLS FIRST, ci.created_at ASC
        LIMIT 1
        FOR UPDATE OF ci SKIP LOCKED
      `;
      if (!record) continue;

      await tx`UPDATE app.canvas_imports SET dispatched_at = NOW() WHERE id = ${record.id}::uuid`;
      await tx`
        INSERT INTO app.import_scheduler_users (user_id, last_dispatched_at)
        VALUES (${record.user_id}::uuid, NOW())
        ON CONFLICT (user_id) DO UPDATE SET last_dispatched_at = EXCLUDED.last_dispatched_at
      `;
      records.push(record);
    }
    return records;
  });

  let enqueued = 0;
  for (const record of selected) {
    try {
      const publish = () => enqueueCanvasJob("canvas-file", {
        importRecordId: record.id,
        jobId: record.job_id,
        userId: record.user_id,
      });
      // the freed slot can go to another user's import, which this request did not start
      const sameImport = getTraceContext()?.subject?.importJobId === record.job_id;
      await (sameImport ? publish() : withoutTrace(publish));
      enqueued += 1;
    } catch (error) {
      await sql`
        UPDATE app.canvas_imports SET dispatched_at = NULL
        WHERE id = ${record.id}::uuid AND status = 'pending'
      `;
      logger.error("canvas file enqueue failed", { error });
    }
  }
  return enqueued;
}
