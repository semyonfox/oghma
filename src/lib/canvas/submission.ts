import { z } from "zod";
import { studentAssignment } from "@/lib/canvas-mcp/src/tools/coursework";
import { canvasIdSchema } from "@/lib/canvas-mcp/src/tools/canvas-id";
import { assignmentFeedbackSchema } from "./assignment-feedback";

export const submissionTypes = ["online_upload", "online_text_entry", "online_url"] as const;
export type SubmissionType = (typeof submissionTypes)[number];
export const maxSubmissionFiles = 10;
export const maxSubmissionText = 100_000;
export const maxSubmissionUrl = 4000;

export const submissionInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("online_text_entry"),
    format: z.literal("markdown").optional(),
    content: z
      .string()
      .max(maxSubmissionText)
      .refine((value) => value.trim().length > 0),
  }),
  z.object({
    type: z.literal("online_url"),
    content: z
      .string()
      .trim()
      .max(maxSubmissionUrl)
      .pipe(
        z.url({
          protocol: /^https?$/,
        }),
      )
      .refine((value) => {
        if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) return false;
        const url = new URL(value);
        return !url.username && !url.password;
      }),
  }),
]);

export function validateFiles(
  files: readonly Pick<File, "name" | "size">[],
  extensions: readonly string[],
  maxBytes: number,
) {
  if (!files.length) return "empty";
  if (files.length > maxSubmissionFiles) return "count";
  if (files.reduce((sum, file) => sum + file.size, 0) > maxBytes) return "size";
  const names = new Set<string>();
  for (const file of files) {
    const name = file.name.trim().toLowerCase();
    if (!name || name === "." || name === ".." || /[/\\\r\n\0]/.test(name) || !file.size) return "invalid";
    if (names.has(name)) return "duplicate";
    names.add(name);
    if (extensions.length && !extensions.some((ext) => name.endsWith(`.${ext}`))) return "extension";
  }
  return null;
}

const attemptSchema = z.object({
  attempt: z.number().int().positive(),
  submittedAt: z.iso.datetime({ offset: true }),
  type: z.string().nullable(),
  late: z.boolean(),
  files: z.array(z.object({ id: canvasIdSchema.nullable(), name: z.string(), size: z.number().nonnegative().nullable() })),
  text: z.string().nullable(),
  url: z.string().nullable(),
  grade: z.string().nullable(),
  score: z.number().nullable(),
});
export type SubmissionAttempt = z.infer<typeof attemptSchema>;

const pledgeRecord = z.object({
  id: z.uuid(),
  pledge: z.string(),
  acceptedAt: z.iso.datetime(),
  outcome: z.enum(["unclear", "sent", "refused"]),
  attempt: z.number().int().positive().nullable(),
});
export type PledgeRecord = z.infer<typeof pledgeRecord>;

export const submissionReceipt = z.object({
  submitted: z.literal(true),
  pledge: pledgeRecord.nullable(),
  id: canvasIdSchema,
  receipt: attemptSchema,
});
export const rejectedSubmission = z.object({ code: z.literal("canvas_rejected"), reason: z.string().nullable() });
export const unsentSubmission = z.object({ code: z.literal("pledge_not_saved") });
export type SubmissionReceipt = z.infer<typeof submissionReceipt>;

export const submissionDetails = z.object({
  url: z.url({ protocol: /^https$/ }),
  trackerId: z.uuid().nullable(),
  contentImport: z.boolean(),
  draftKey: z.string(),
  reviewKey: z.string(),
  assignment: studentAssignment,
  description: z.string().nullable(),
  types: z.array(z.enum(submissionTypes)),
  extensions: z.array(z.string()),
  maxBytes: z.number().positive(),
  restriction: z
    .enum([
      "closed",
      "locked",
      "excused",
      "attempts",
      "group",
      "external",
      "unsupported",
      "unavailable",
    ])
    .nullable(),
  pledge: z.string().nullable(),
  pledges: z.array(pledgeRecord),
  attempt: z.number().int().nonnegative(),
  allowedAttempts: z.number().int().nonnegative().nullable(),
  history: z.array(attemptSchema),
  feedback: assignmentFeedbackSchema.nullable(),
});
export type SubmissionDetails = z.infer<typeof submissionDetails>;
