import { NextResponse } from "next/server";
import {
  requireAuth,
  withErrorHandler,
  ApiError,
  parseJsonObject,
  requireValidId,
} from "@/lib/api-error";
import sql from "@/database/pgsql";
import { getAppAction } from "@/lib/chat/app-actions";
import { canvasMcpStudentTools } from "@/lib/canvas/mcp";
import {
  CanvasClient,
  type FetchLike,
} from "@/lib/canvas-mcp/src/canvas/client";
import { executeTool } from "@/lib/canvas-mcp/src/tools/types";
import { loadCanvasCredentials } from "@/lib/canvas/credentials";
import { safeCanvasFetch } from "@/lib/canvas/safe-fetch";
import {
  actionExpired,
  canvasActionFingerprint,
  requiresToolConfirmation,
} from "@/lib/chat/actions";
import logger from "@/lib/logger";
import { checkRateLimit } from "@/lib/rate-limiter";

interface ActionRow {
  id: string;
  tool_name: string;
  input: unknown;
  status: string;
  session_id: string | null;
  target_origin: string | null;
  target_fingerprint: string | null;
  preview: unknown;
}
interface ShownActionRow extends Omit<ActionRow, "target_fingerprint" | "session_id"> {
  preview: unknown;
  can_undo: boolean;
  undone: boolean;
}
type Context = { params: Promise<{ id: string }> };

export const GET = withErrorHandler(async (_request, context: Context) => {
  const user = await requireAuth();
  const id = requireValidId((await context.params).id);
  const [action] = await sql<ShownActionRow[]>`
    SELECT id, tool_name, input, status, target_origin, preview,
      undo IS NOT NULL AND undone_at IS NULL AS can_undo, undone_at IS NOT NULL AS undone
    FROM app.chat_tool_actions
    WHERE id = ${id}::uuid AND user_id = ${user.user_id}::uuid
      AND session_version = ${user.session_version} AND NOT ${actionExpired()}
  `;
  if (!action) throw new ApiError(404, "Action is missing or expired");
  return NextResponse.json(action, {
    headers: { "Cache-Control": "no-store" },
  });
});

async function undoAction(id: string, user: { user_id: string; session_version: number }) {
  const [action] = await sql<{ tool_name: string; session_id: string; undo: unknown }[]>`
    UPDATE app.chat_tool_actions SET undone_at = NOW()
    WHERE id = ${id}::uuid AND user_id = ${user.user_id}::uuid AND session_version = ${user.session_version}
      AND status = 'completed' AND undo IS NOT NULL AND undone_at IS NULL
    RETURNING tool_name, session_id, undo
  `;
  const appAction = action && getAppAction(action.tool_name);
  if (!appAction) throw new ApiError(409, "This can't be undone any more");
  try {
    const left = await appAction.undo({ userId: user.user_id, sessionId: action.session_id }, action.undo);
    return NextResponse.json({ status: "completed", undone: true, left });
  } catch (error) {
    logger.error("chat action undo failed", { tool: action.tool_name, error });
    await sql`UPDATE app.chat_tool_actions SET undone_at = NULL WHERE id = ${id}::uuid`;
    throw new ApiError(502, "Could not undo this. Try again.");
  }
}

export const POST = withErrorHandler(async (request, context: Context) => {
  const user = await requireAuth();
  const id = requireValidId((await context.params).id);
  const limited = await checkRateLimit("chat", user.user_id);
  if (limited) return limited;
  const body = await parseJsonObject(request, 1024);
  if (
    Object.keys(body).length !== 1 ||
    (body.decision !== "approve" && body.decision !== "reject" && body.decision !== "undo")
  )
    throw new ApiError(400, "Choose approve, reject or undo");
  if (body.decision === "undo") return undoAction(id, user);
  // claiming is one-way: retries cannot repeat a write whose provider response was lost
  const [action] = await sql<ActionRow[]>`
    UPDATE app.chat_tool_actions a SET status = ${body.decision === "approve" ? "executing" : "rejected"}
    FROM app.login l
    WHERE a.id = ${id}::uuid AND a.user_id = ${user.user_id}::uuid AND a.status = 'pending'
      AND a.expires_at > NOW() AND a.session_version = ${user.session_version}
      AND l.user_id = a.user_id AND l.session_version = a.session_version
      AND l.is_active = true AND l.deleted_at IS NULL AND l.email_verified = true
    RETURNING a.id, a.tool_name, a.input, a.status, a.session_id, a.target_origin, a.target_fingerprint, a.preview
  `;
  if (!action) throw new ApiError(409, "Action is already handled or expired");
  if (body.decision === "reject")
    return NextResponse.json({ status: "rejected" });
  const appAction = getAppAction(action.tool_name);
  if (appAction) {
    if (!action.session_id) throw new ApiError(409, "This chat is gone. Nothing was changed.");
    try {
      const { undo, href } = await appAction.approve(
        { userId: user.user_id, sessionId: action.session_id },
        action.input,
        action.preview,
      );
      await sql`
        UPDATE app.chat_tool_actions SET status = 'completed', undo = ${JSON.stringify(undo)}::text::jsonb,
          preview = preview || ${JSON.stringify(href ? { href } : {})}::text::jsonb
        WHERE id = ${id}::uuid AND status = 'executing'
      `;
      return NextResponse.json({ status: "completed", href });
    } catch (error) {
      logger.warn("chat action failed", { tool: action.tool_name, error });
      await sql`UPDATE app.chat_tool_actions SET status = 'failed' WHERE id = ${id}::uuid AND status = 'executing'`;
      throw new ApiError(409, "Something changed since this was suggested. Nothing was changed, so ask again.");
    }
  }
  try {
    if (!requiresToolConfirmation(action.tool_name) || !action.tool_name.startsWith("canvas_"))
      throw new Error("Invalid action type");
    const definition = canvasMcpStudentTools.find(
      (tool) => tool.name === action.tool_name,
    );
    if (!definition) throw new Error("Canvas action is unavailable");
    const credentials = await loadCanvasCredentials(user.user_id);
    if (
      !credentials ||
      canvasActionFingerprint(credentials) !== action.target_fingerprint
    )
      throw new Error("Canvas connection changed. Request a new action.");
    const origin = new URL(`https://${credentials.domain}`).origin;
    const guardedFetch: FetchLike = (url, init) => {
      if (
        new URL(url).origin !== origin ||
        (init?.body != null && typeof init.body !== "string")
      )
        throw new Error("Unsafe Canvas request");
      return safeCanvasFetch(
        url,
        Object.fromEntries(new Headers(init?.headers).entries()),
        false,
        {
          method: init?.method,
          body: init?.body ?? undefined,
          signal: init?.signal ?? undefined,
        },
      );
    };
    const client = new CanvasClient({ ...credentials, fetch: guardedFetch });
    const result = await executeTool(
      definition,
      definition.inputSchema.parse(action.input),
      { canvas: client },
    );
    if (result.isError) throw new Error("Canvas action failed");
    await sql`UPDATE app.chat_tool_actions SET status = 'completed' WHERE id = ${id}::uuid AND status = 'executing'`;
    return NextResponse.json({ status: "completed" });
  } catch {
    await sql`UPDATE app.chat_tool_actions SET status = 'failed' WHERE id = ${id}::uuid AND status = 'executing'`;
    throw new ApiError(
      502,
      "Action did not finish. Check the destination before requesting it again.",
    );
  }
});
