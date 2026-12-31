import { NextResponse } from "next/server";
import type postgres from "postgres";
import sql from "@/database/pgsql";
import { isUniqueViolation } from "@/database/errors";
import { ApiError, requireAuth, withErrorHandler, type RouteParamsContext } from "@/lib/api-error";
import { enqueueCanvasJob } from "@/lib/queue";
import { isUuid } from "@/lib/vault/jobs";

// starts an import the user has seen the preview of
export const POST = withErrorHandler(
  async (_request, { params }: RouteParamsContext<{ jobId: string }>) => {
    const user = await requireAuth();
    const { jobId } = await params;
    if (!isUuid(jobId)) throw new ApiError(404, "Import not found");

    const s3Key = await sql.begin(async (tx: postgres.TransactionSql) => {
      const [job] = await tx<{ input_s3_key: string }[]>`
        UPDATE app.canvas_import_jobs job
        SET status = 'queued', updated_at = NOW()
        FROM app.vault_artifacts upload
        WHERE job.id = ${jobId}::uuid AND job.user_id = ${user.user_id}::uuid
          AND job.type = 'vault-import' AND job.status = 'ready'
          AND upload.job_id = job.id AND upload.kind = 'upload' AND upload.expires_at > NOW()
        RETURNING job.input_s3_key
      `;
      if (!job) throw new ApiError(409, "This preview has expired. Upload the ZIP again.");
      await tx`UPDATE app.vault_import_plans SET confirmed_at = NOW() WHERE job_id = ${jobId}::uuid`;
      return job.input_s3_key;
    }).catch((error: unknown) => {
      throw isUniqueViolation(error) ? new ApiError(409, "Import already in progress") : error;
    });

    try {
      await enqueueCanvasJob("vault-import", { jobId, userId: user.user_id, s3Key }, { attempts: 1 });
    } catch (error) {
      // back to the preview, so the button can be pressed again
      await sql`
        UPDATE app.canvas_import_jobs SET status = 'ready', updated_at = NOW()
        WHERE id = ${jobId}::uuid AND status = 'queued'
      `;
      throw error;
    }
    return NextResponse.json({ jobId });
  },
);
