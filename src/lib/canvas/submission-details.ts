import { createHash } from "node:crypto";
import { z } from "zod";
import { ApiError } from "@/lib/api-errors";
import { config } from "@/lib/config";
import { canvasContentEnabled } from "./content-policy";
import { canvasIdSchema } from "@/lib/canvas-mcp/src/tools/canvas-id";
import { studentAssignment, submissionMark } from "@/lib/canvas-mcp/src/tools/coursework";
import { canvasFeedbackSubmissionSchema } from "./assignment-feedback";
import { assignmentFeedback, stripHtmlToText } from "./content-formatting";
import type { LoadedAssignment } from "./load-assignment";
import { listPledges } from "./pledge-records";
import { submissionTypes, type SubmissionAttempt, type SubmissionDetails } from "./submission";

const timestamp = z.iso.datetime({ offset: true }).nullish();
const attachmentSchema = z.object({
  id: canvasIdSchema.optional(),
  display_name: z.string().nullish(),
  filename: z.string().nullish(),
  size: z.number().nonnegative().nullish(),
});
export const canvasAttempt = z.object({
  assignment_id: canvasIdSchema.optional(),
  user_id: canvasIdSchema.optional(),
  attempt: z.number().int().nonnegative().nullish(),
  submitted_at: timestamp,
  submission_type: z.string().nullish(),
  attachments: z.array(attachmentSchema).nullish(),
  late: z.boolean().nullish(),
  body: z.string().nullish(),
  url: z.string().nullish(),
  posted_at: timestamp,
  score: z.number().nullish(),
  grade: z.string().nullish(),
  grade_matches_current_submission: z.boolean().nullish(),
});

export function toAttempt(data: z.infer<typeof canvasAttempt>): SubmissionAttempt | null {
  if (!data.attempt || !data.submitted_at) return null;
  const marked = data.posted_at !== null && data.grade_matches_current_submission !== false;
  return {
    attempt: data.attempt,
    submittedAt: data.submitted_at,
    type: data.submission_type ?? null,
    late: Boolean(data.late),
    files: (data.attachments ?? []).map((file) => ({
      id: file.id ?? null,
      name: file.display_name || file.filename || String(file.id ?? ""),
      size: file.size ?? null,
    })),
    text: data.submission_type === "online_text_entry" && data.body ? stripHtmlToText(data.body) : null,
    url: data.submission_type === "online_url" ? (data.url ?? null) : null,
    grade: marked ? (data.grade ?? null) : null,
    score: marked ? (data.score ?? null) : null,
  };
}

const canvasSubmission = canvasAttempt.extend({
  assignment_id: canvasIdSchema,
  user_id: canvasIdSchema,
  attempt: z.number().int().nonnegative().nullable(),
  extra_attempts: z.number().int().nullish(),
  submission_history: z.array(canvasAttempt).nullish(),
});
const conditions = z.object({
  can_submit: z.boolean().nullish(),
  allowed_attempts: z.number().int().nullish(),
  allowed_extensions: z.array(z.string()).nullish(),
  academic_integrity_pledge: z.string().nullish(),
  group_category_id: canvasIdSchema.nullish(),
  is_quiz_assignment: z.boolean().nullish(),
  require_lockdown_browser: z.boolean().nullish(),
  turnitin_enabled: z.boolean().nullish(),
  vericite_enabled: z.boolean().nullish(),
  external_tool_tag_attributes: z.object({}).nullish(),
});

function fingerprint(parts: unknown[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export async function readSubmissionDetails(loaded: LoadedAssignment) {
  const { client, path, id, url, userId, assignmentId, assignment: raw } = loaded;
  const limits = conditions.safeParse(raw);
  const item = studentAssignment.safeParse(raw);
  if (!limits.success || !item.success)
    throw new ApiError(502, "Could not check the Canvas assignment rules");
  const assignment = item.data;
  const rules = limits.data;
  const result = await client.getPath(
    `${path}/submissions/self?include[]=submission_history&include[]=submission_comments&include[]=rubric_assessment`,
  );
  if (result.unauthorized) throw new ApiError(409, "Reconnect Canvas in Settings");
  const latest = canvasSubmission.safeParse(result.error || result.forbidden ? null : result.data);
  const submission = latest.success ? latest.data : null;
  if (submission && submission.assignment_id !== assignmentId) {
    throw new ApiError(502, "Canvas returned a different assignment");
  }
  const record = submission ? result.data : null;
  const mark = submissionMark.safeParse(record);
  if (mark.success) assignment.submission = { ...assignment.submission, ...mark.data };
  const feedback = canvasFeedbackSubmissionSchema.safeParse(record);
  const attempt = submission?.attempt ?? 0;
  const allowedAttempts =
    rules.allowed_attempts == null || rules.allowed_attempts < 0
      ? null
      : Math.max(0, rules.allowed_attempts + (submission?.extra_attempts ?? 0));
  const history = new Map<number, SubmissionAttempt>();
  for (const entry of [...(submission?.submission_history ?? []), ...(submission ? [submission] : [])]) {
    if (entry.assignment_id && entry.assignment_id !== assignmentId) continue;
    if (entry.user_id && entry.user_id !== submission?.user_id) continue;
    const value = toAttempt(entry);
    if (value) history.set(value.attempt, value);
  }
  const types = submissionTypes.filter((type) => assignment.submission_types?.includes(type));
  const extensions = (rules.allowed_extensions ?? [])
    .map((ext) => ext.trim().replace(/^\./, "").toLowerCase())
    .filter(Boolean);
  const now = Date.now();
  function restriction(): SubmissionDetails["restriction"] {
    if (assignment.submission?.excused) return "excused";
    if (assignment.lock_at && Date.parse(assignment.lock_at) <= now) return "closed";
    if (
      assignment.locked_for_user ||
      assignment.published === false ||
      (assignment.unlock_at && Date.parse(assignment.unlock_at) > now)
    )
      return "locked";
    if (rules.group_category_id) return "group";
    if (
      rules.is_quiz_assignment ||
      rules.require_lockdown_browser ||
      rules.turnitin_enabled ||
      rules.vericite_enabled ||
      rules.external_tool_tag_attributes ||
      assignment.submission_types?.some((t) => t === "external_tool" || t === "online_quiz")
    )
      return "external";
    if (!types.length) return "unsupported";
    if (allowedAttempts !== null && attempt >= allowedAttempts) return "attempts";
    if (!rules.can_submit || !submission || (submission.submitted_at && !attempt)) return "unavailable";
    return null;
  }
  const pledge = rules.academic_integrity_pledge?.trim() ? rules.academic_integrity_pledge : null;
  const draftKey = fingerprint([userId, url, submission?.user_id]);
  const details: Omit<SubmissionDetails, "pledges"> = {
    url,
    trackerId: id,
    contentImport: canvasContentEnabled(),
    draftKey,
    reviewKey: fingerprint([
      draftKey,
      assignment.name,
      raw.description,
      assignment.points_possible,
      assignment.due_at,
      assignment.lock_at,
      types,
      extensions,
      allowedAttempts,
      attempt,
      submission?.submitted_at,
      pledge,
    ]),
    assignment,
    description: typeof raw.description === "string" ? raw.description : null,
    types,
    extensions,
    maxBytes: config.upload.maxFileSizeBytes,
    restriction: restriction(),
    pledge,
    attempt,
    allowedAttempts,
    history: [...history.values()].sort((a, b) => b.attempt - a.attempt),
    feedback: feedback.success
      ? assignmentFeedback({
          ...feedback.data,
          assignment: {
            rubric: canvasFeedbackSubmissionSchema.shape.assignment.safeParse(raw).data?.rubric,
          },
        })
      : null,
  };
  return { details, studentId: submission?.user_id };
}

export async function readSubmissionView(loaded: LoadedAssignment): Promise<SubmissionDetails> {
  const [{ details }, pledges] = await Promise.all([readSubmissionDetails(loaded), listPledges(loaded)]);
  return { ...details, pledges };
}
