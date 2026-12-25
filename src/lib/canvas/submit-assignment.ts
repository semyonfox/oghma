import { NextResponse } from "next/server";
import { FormData as UploadForm } from "undici";
import { z } from "zod";
import sql from "@/database/pgsql";
import { ApiError, parseJson } from "@/lib/api-error";
import { BodyTooLargeError, readBoundedBody } from "@/lib/http/bounded-body";
import logger from "@/lib/logger";
import { checkRateLimit } from "@/lib/rate-limiter";
import { ensureRedisReady, redis } from "@/lib/redis";
import { canvasIdSchema } from "@/lib/canvas-mcp/src/tools/canvas-id";
import type { LoadedAssignment } from "./load-assignment";
import { safeCanvasFetch } from "./safe-fetch";
import { submissionInput, validateFiles, type PledgeRecord, type SubmissionDetails } from "./submission";
import { markPledgeRefused, markPledgeSent, savePledge } from "./pledge-records";
import { canvasAttempt, readSubmissionDetails, toAttempt } from "./submission-details";
import { submissionHtml } from "./submission-text";
import { stripHtmlToText } from "./content-formatting";

const uploadTicket = z.object({
  upload_url: z.url({ protocol: /^https$/ }),
  upload_params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
});
const uploadedFile = z.object({ id: canvasIdSchema });
const acceptedSubmission = canvasAttempt.extend({ id: canvasIdSchema });
const noConfirmation = "Submission could not be confirmed. Check Canvas before trying again.";
const accept = "application/json+canvas-string-ids";
// canvas checks these before it records an attempt, so the student can safely send again
const refusals = new Set([400, 401, 403, 404, 422, 429]);
const canvasMessage = z.object({ message: z.string() });
const canvasErrors = z.object({
  errors: z.union([z.array(canvasMessage), z.record(z.string(), z.array(canvasMessage))]),
});

class SubmissionRefused extends Error {
  constructor(readonly reason: string | null) {
    super("Canvas refused the submission");
  }
}

async function refusalReason(response: CanvasResponse) {
  try {
    const body: unknown = JSON.parse(new TextDecoder().decode(await readBoundedBody(response, 64 * 1024)));
    const listed = canvasErrors.safeParse(body);
    const single = canvasMessage.safeParse(body);
    const messages = listed.success
      ? Object.values(listed.data.errors).flat().map((error) => error.message)
      : single.success ? [single.data.message] : [];
    return stripHtmlToText(messages.join(" ")).slice(0, 500) || null;
  } catch {
    return null;
  }
}

type CanvasResponse = Awaited<ReturnType<typeof safeCanvasFetch>>;

async function responseData(response: CanvasResponse): Promise<unknown> {
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Canvas request failed");
  }
  const bytes = await readBoundedBody(response, 2 * 1024 * 1024);
  return JSON.parse(new TextDecoder().decode(bytes));
}

type ReviewedDetails = Omit<SubmissionDetails, "pledges">;

async function readFiles(request: Request, details: ReviewedDetails): Promise<File[]> {
  try {
    const bytes = await readBoundedBody(request, details.maxBytes + 64 * 1024);
    const form = await new Response(bytes, {
      headers: { "Content-Type": request.headers.get("content-type") ?? "" },
    }).formData();
    const entries = form.getAll("files");
    const files = entries.filter((file) => typeof file !== "string");
    if (files.length !== entries.length || validateFiles(files, details.extensions, details.maxBytes)) {
      throw new ApiError(400, "Check the files, file types and combined size");
    }
    return files;
  } catch (error) {
    if (error instanceof BodyTooLargeError) throw new ApiError(413, "The files exceed the upload limit");
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "Invalid file upload");
  }
}

async function uploadFile(loaded: LoadedAssignment, file: File) {
  const { client, path } = loaded;
  const auth = { Authorization: `Bearer ${client.token}`, Accept: accept };
  const response = await safeCanvasFetch(
    `${client.baseUrl}${path}/submissions/self/files`,
    { ...auth, "Content-Type": "application/json" },
    false,
    {
      method: "POST",
      body: JSON.stringify({
        name: file.name,
        size: file.size,
        content_type: file.type || "application/octet-stream",
        on_duplicate: "rename",
      }),
    },
  );
  const ticket = uploadTicket.parse(await responseData(response));
  // signed fields must stay in order, followed by the file. storage never receives a Canvas token
  const body = new UploadForm();
  for (const [key, value] of Object.entries(ticket.upload_params)) body.append(key, String(value));
  body.append("file", file, file.name);
  let upload = await safeCanvasFetch(ticket.upload_url, {}, false, { method: "POST", body });
  const location = upload.headers.get("location");
  if (location && (upload.status === 201 || [301, 302, 303, 307, 308].includes(upload.status))) {
    await upload.body?.cancel();
    const confirmation = new URL(location, ticket.upload_url);
    if (
      confirmation.origin !== new URL(client.baseUrl).origin ||
      !/^\/api\/v1\/files\/\d+(?:\/create_success)?\/?$/.test(confirmation.pathname)
    ) {
      throw new Error("Unexpected Canvas file confirmation");
    }
    upload = await safeCanvasFetch(confirmation.href, auth);
  }
  return uploadedFile.parse(await responseData(upload)).id;
}

type Submission =
  | { submission_type: "online_text_entry"; body: string }
  | { submission_type: "online_url"; url: string }
  | { submission_type: "online_upload"; file_ids: string[] };

async function prepareSubmission(request: Request, loaded: LoadedAssignment, details: ReviewedDetails) {
  if (request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
    if (!details.types.includes("online_upload"))
      throw new ApiError(400, "Canvas does not accept files here");
    const limited = await checkRateLimit("upload", loaded.userId);
    if (limited) return limited;
    const files = await readFiles(request, details);
    const file_ids: string[] = [];
    try {
      for (const file of files) file_ids.push(await uploadFile(loaded, file));
    } catch {
      return NextResponse.json(
        {
          code: "file_upload_failed",
          error: "File upload failed. No submission was sent. Check Canvas for uploaded files.",
        },
        { status: 502 },
      );
    }
    return { submission: { submission_type: "online_upload", file_ids } as const, files };
  }
  const parsed = submissionInput.safeParse(await parseJson(request));
  if (!parsed.success) throw new ApiError(400, "Enter valid submission text or an HTTP website URL");
  if (!details.types.includes(parsed.data.type))
    throw new ApiError(400, "This submission type is not accepted by the assignment");
  const content = parsed.data.content;
  const submission: Submission =
    parsed.data.type === "online_url"
      ? { submission_type: parsed.data.type, url: content }
      : { submission_type: parsed.data.type, body: submissionHtml(content, parsed.data.format) };
  if (submission.submission_type === "online_text_entry" && !submission.body.trim()) {
    throw new ApiError(400, "The formatted submission is empty");
  }
  return { submission, files: [] };
}

async function sendOnce(
  loaded: LoadedAssignment,
  submission: Submission,
  files: File[],
  attempt: number,
  studentId: string,
) {
  const { client, path, assignmentId } = loaded;
  try {
    const response = await safeCanvasFetch(
      `${client.baseUrl}${path}/submissions`,
      { Authorization: `Bearer ${client.token}`, Accept: accept, "Content-Type": "application/json" },
      false,
      { method: "POST", body: JSON.stringify({ submission }), signal: AbortSignal.timeout(30_000) },
    );
    if (refusals.has(response.status)) throw new SubmissionRefused(await refusalReason(response));
    const result = acceptedSubmission.parse(await responseData(response));
    const receipt = toAttempt(result);
    if (
      !receipt ||
      receipt.attempt <= attempt ||
      result.assignment_id !== assignmentId ||
      result.user_id !== studentId ||
      receipt.type !== submission.submission_type
    )
      throw new Error("Missing Canvas receipt");
    if (submission.submission_type === "online_upload") {
      // Canvas can copy a file to a new ID when it becomes a submission attachment
      const attachments = [...(result.attachments ?? [])];
      for (const [index, file] of files.entries()) {
        const match = attachments.findIndex(
          (a) =>
            a.id === submission.file_ids[index] ||
            (a.size === file.size && (a.display_name === file.name || a.filename === file.name)),
        );
        if (match < 0) throw new Error("Missing submission attachment");
        attachments.splice(match, 1);
      }
    }
    return { submitted: true, id: result.id, receipt };
  } catch (error) {
    if (error instanceof SubmissionRefused) throw error;
    // a timeout, a partial receipt and a lost response may all have used an attempt
    throw new ApiError(502, noConfirmation);
  }
}

async function checkReview(request: Request, loaded: LoadedAssignment) {
  const { details, studentId } = await readSubmissionDetails(loaded);
  if (details.restriction || !studentId)
    throw new ApiError(409, "Canvas is not accepting this submission here");
  if (request.headers.get("x-assignment-review") !== details.reviewKey) {
    throw new ApiError(409, "The assignment or your attempt changed. Check Canvas and review it again.");
  }
  if (details.pledge && request.headers.get("x-pledge-accepted") !== "true") {
    throw new ApiError(400, "Accept the academic integrity pledge before submitting.");
  }
  return { loaded, details, studentId };
}

function pledgeUpdateFailed() {
  logger.warn("canvas pledge record update failed");
}

export async function submitAssignment(request: Request, load: () => Promise<LoadedAssignment>) {
  const initial = await checkReview(request, await load());
  const prepared = await prepareSubmission(request, initial.loaded, initial.details);
  if (prepared instanceof NextResponse) return prepared;
  const { loaded, details, studentId } = prepared.files.length
    ? await checkReview(request, await load())
    : initial;

  // two tabs can review the same attempt before either gets a receipt. keep
  // the claim beyond the 30s request deadline, including after a lost response
  const key = `canvas:submission:${details.draftKey}:${details.attempt}`;
  if (!(await ensureRedisReady())) throw new ApiError(503, noConfirmation);
  const claimed = await redis.set(key, "1", "EX", 60, "NX").catch(() => undefined);
  if (claimed !== "OK") throw new ApiError(claimed === null ? 409 : 503, noConfirmation);

  const { id, userId, domain, courseId, assignmentId } = loaded;
  let pledge: PledgeRecord | null = null;
  if (details.pledge) {
    try {
      pledge = await savePledge(loaded, details.assignment.name, details.pledge);
    } catch {
      await redis.del(key).catch(() => undefined);
      return NextResponse.json(
        { code: "pledge_not_saved", error: "Your pledge could not be saved, so nothing was sent. Try again." },
        { status: 503 },
      );
    }
  }

  let result: Awaited<ReturnType<typeof sendOnce>>;
  try {
    result = await sendOnce(loaded, prepared.submission, prepared.files, details.attempt, studentId);
  } catch (error) {
    if (!(error instanceof SubmissionRefused)) throw error;
    // if this fails the claim still expires after a minute
    await redis.del(key).catch(() => undefined);
    if (pledge) await markPledgeRefused(pledge.id, userId).catch(pledgeUpdateFailed);
    return NextResponse.json(
      { code: "canvas_rejected", reason: error.reason, error: "Canvas did not accept this submission." },
      { status: 422 },
    );
  }
  if (pledge) {
    pledge = { ...pledge, outcome: "sent", attempt: result.receipt.attempt };
    await markPledgeSent(pledge.id, userId, result.receipt.attempt, result.id).catch(pledgeUpdateFailed);
  }
  if (id) {
    try {
      await sql`
        UPDATE app.assignments
        SET status = 'done', submitted_at = ${result.receipt.submittedAt}::timestamptz, updated_at = NOW()
        WHERE id = ${id}::uuid AND user_id = ${userId}::uuid AND source = 'canvas' AND canvas_domain = ${domain}
          AND canvas_course_id = ${courseId}::bigint AND canvas_assignment_id = ${assignmentId}::bigint
          AND (submitted_at IS NULL OR submitted_at <= ${result.receipt.submittedAt}::timestamptz)
      `;
    } catch {
      logger.warn("canvas submission tracker update failed");
    }
  }
  return NextResponse.json({ ...result, pledge }, { headers: { "Cache-Control": "private, no-store" } });
}
