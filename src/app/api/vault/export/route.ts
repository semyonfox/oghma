import { NextResponse } from "next/server";
import type postgres from "postgres";
import { withErrorHandler, requireAuth } from "@/lib/api-error";
import { reserveVaultExport, lockVaultExport } from "@/lib/vault/artifacts";
import { checkRateLimit } from "@/lib/rate-limiter";
import sql from "@/database/pgsql";
import { isUniqueViolation } from "@/database/errors";
import { enqueueCanvasJob } from "@/lib/queue";
import {
  expireStaleVaultJobs,
  findActiveVaultJob,
} from "@/lib/vault/jobs";

interface VaultJobIdRow {
  id: string;
}

/**
 * POST /api/vault/export
 *
 * Creates a vault-export job and dispatches it to the configured queue.
 * Returns 409 if an active export already exists; pass ?force=true to cancel and replace.
 * Response: { jobId }
 */
export const POST = withErrorHandler(async (request) => {
  const user = await requireAuth();
  const limited = await checkRateLimit("upload", user.user_id);
  if (limited) return limited;
  const { searchParams } = new URL(request.url);
  const force = searchParams.get("force") === "true";

  // a job whose worker died must not hold the single active slot forever
  await expireStaleVaultJobs(user.user_id);
  const existing = await findActiveVaultJob(user.user_id, "vault-export");

  if (existing && !force) {
    return NextResponse.json(
      { error: "Export already in progress", activeJobId: existing },
      { status: 409 },
    );
  }

  let jobId: string;
  try {
    jobId = await sql.begin(async (tx: postgres.TransactionSql) => {
      await lockVaultExport(tx, user.user_id);
      if (existing) {
        // also set cancel_requested_at so any running worker stops cooperatively
        await tx`
          UPDATE app.canvas_import_jobs
          SET status = 'cancelled', completed_at = NOW(), cancel_requested_at = NOW(), updated_at = NOW()
          WHERE user_id = ${user.user_id}::uuid
            AND type = 'vault-export'
            AND status IN ('queued', 'processing')
        `;
      }
      const [row] = await tx<VaultJobIdRow[]>`
        INSERT INTO app.canvas_import_jobs (user_id, type, status)
        VALUES (${user.user_id}::uuid, 'vault-export', 'queued')
        RETURNING id
      `;
      await reserveVaultExport(tx, user.user_id, row.id);
      return row.id;
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const active = await findActiveVaultJob(user.user_id, "vault-export");
    return NextResponse.json(
      { error: "Export already in progress", activeJobId: active ?? undefined },
      { status: 409 },
    );
  }

  try {
    await enqueueCanvasJob("vault-export", {
      jobId,
      userId: user.user_id,
    }, { attempts: 1 });
  } catch (err) {
    // Enqueue failed. Fail the orphaned queue row so it does not block future requests.
    await sql`
      UPDATE app.canvas_import_jobs
      SET status = 'failed', error_message = 'Failed to enqueue job', completed_at = NOW(), updated_at = NOW()
      WHERE id = ${jobId}::uuid
    `;
    throw err;
  }

  return NextResponse.json({ jobId });
});
