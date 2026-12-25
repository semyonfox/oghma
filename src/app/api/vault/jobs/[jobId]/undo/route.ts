import { NextResponse } from "next/server";
import { ApiError, requireAuth, withErrorHandler, type RouteParamsContext } from "@/lib/api-error";
import { isUuid } from "@/lib/vault/jobs";
import { undoVaultImport } from "@/lib/vault/undo-import";

export const POST = withErrorHandler(
  async (_request, { params }: RouteParamsContext<{ jobId: string }>) => {
    const user = await requireAuth();
    const { jobId } = await params;
    if (!isUuid(jobId)) throw new ApiError(404, "Import not found");
    return NextResponse.json(await undoVaultImport(user.user_id, jobId));
  },
);
