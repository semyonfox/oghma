import { z, ZodType } from "zod";
import { NextResponse } from "next/server";
import { generateTraceId, getTraceId } from "@/lib/trace";
import { canvasIdForBigintColumn } from "@/lib/canvas/id";
import { NOTE_PINNED } from "@/lib/notes/types/meta";
import { CHAT_MESSAGE_MAX_CHARS } from "@/lib/chat/types";


export const noteCreateSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().max(500).optional(),
  content: z.string().optional(),
  isFolder: z.boolean().optional(),
  is_folder: z.boolean().optional(),
  pid: z.string().uuid().nullish(),
});

export const noteUpdateSchema = z
  .object({
    title: z.string().max(500).optional(),
    content: z.string().optional(),
    pinned: z
      .union([z.literal(NOTE_PINNED.UNPINNED), z.literal(NOTE_PINNED.PINNED)])
      .optional(),
    // updatedAt the client last saw; the save is refused with 409 if the note
    // moved on since, so one device cannot silently overwrite another
    expectedUpdatedAt: z.iso.datetime({ offset: true }).optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.content !== undefined ||
      data.pinned !== undefined,
    {
      message: "At least one supported note field is required",
    },
  );

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  password: z.string().min(1, "Password is required").max(128),
  rememberMe: z.boolean().optional(),
});

export const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  password: z.string(),
  agentClaimToken: z.string().length(64).optional(),
  agentUserCode: z.string().regex(/^\d{6}$/).optional(),
}).refine(
  (data) => Boolean(data.agentClaimToken) === Boolean(data.agentUserCode),
  { message: "Agent registration claims require both a token and a six-digit code" },
);

export const agentRegistrationSchema = z.object({
  type: z.literal("service_auth"),
  login_hint: z.string().email().max(255).trim(),
});

export const agentRegistrationClaimSchema = z.object({
  claim_token: z.string().length(64),
});

export const agentRegistrationCompleteSchema = z.object({
  claim_token: z.string().length(64),
  user_code: z.string().regex(/^\d{6}$/),
});

const quizMaxQuestions = z.coerce.number().int().min(1).max(100).optional();
const canvasBigintId = z
  .union([z.string(), z.number()])
  .transform((value, context) => {
    try {
      return canvasIdForBigintColumn(value, "Canvas ID");
    } catch (error) {
      context.addIssue({
        code: "custom",
        message: error instanceof Error ? error.message : "Invalid Canvas ID",
      });
      return z.NEVER;
    }
  });

export const quizSessionCreateSchema = z.discriminatedUnion("filterType", [
  z
    .object({
      filterType: z.literal("course"),
      filterValue: canvasBigintId,
      maxQuestions: quizMaxQuestions,
      exam: z.uuid().optional(),
    })
    .strict(),
  z
    .object({
      filterType: z.literal("module"),
      filterValue: canvasBigintId,
      maxQuestions: quizMaxQuestions,
      exam: z.uuid().optional(),
    })
    .strict(),
  z
    .object({
      filterType: z.literal("note"),
      filterValue: z.array(z.string().uuid()).min(1),
      maxQuestions: quizMaxQuestions,
      exam: z.uuid().optional(),
    })
    .strict(),
  z
    .object({
      filterType: z.literal("search"),
      filterValue: z.string().trim().min(2).max(2000),
      maxQuestions: quizMaxQuestions,
      exam: z.uuid().optional(),
    })
    .strict(),
  z
    .object({
      filterType: z.literal("chat_session"),
      filterValue: z.string().uuid(),
      maxQuestions: quizMaxQuestions,
      exam: z.uuid().optional(),
    })
    .strict(),
  z
    .object({
      filterType: z.literal("all"),
      maxQuestions: quizMaxQuestions,
      exam: z.uuid().optional(),
    })
    .strict(),
]);

const isoDateTime = z.string().datetime({ offset: true });

const nullableText = z.string().max(500).nullable();

export const assignmentCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    description: z.string().max(10000).nullable().optional(),
    course_name: nullableText.optional(),
    course_color: nullableText.optional(),
    due_at: isoDateTime.nullable().optional(),
    estimated_hours: z.number().finite().min(0).nullable().optional(),
  })
  .strict();

export const assignmentUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(500).optional(),
    description: z.string().max(10000).nullable().optional(),
    status: z.enum(["upcoming", "in_progress", "done", "late"]).optional(),
    estimated_hours: z.number().finite().min(0).nullable().optional(),
    course_color: nullableText.optional(),
    due_at: isoDateTime.nullable().optional(),
    seen_due_at: isoDateTime.optional(),
    course_name: nullableText.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field is required",
  });

const studyTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

export const studyPlanSchema = z
  .object({
    enabled: z.boolean(),
    timezone: z.string().max(100).refine((timeZone) => {
      if (!/^[A-Za-z]/.test(timeZone)) return false;
      try {
        new Intl.DateTimeFormat("en", { timeZone });
        return true;
      } catch {
        return false;
      }
    }, "Invalid time zone"),
    studyStart: studyTime,
    studyEnd: studyTime,
    days: z.array(z.int().min(0).max(6)).min(1).max(7).refine(days => new Set(days).size === days.length),
    blockMinutes: z.literal([30, 60, 90, 120]),
    dailyMinutes: z.int().min(30).max(720),
    busyCalendarUrl: z.string().trim().min(1).max(8192).nullish(),
  })
  .strict()
  .refine(plan => plan.studyStart < plan.studyEnd, {
    message: "Study end must be after study start",
    path: ["studyEnd"],
  });

export type StudyPlanInput = z.infer<typeof studyPlanSchema>;

export const timeBlockCreateSchema = z
  .object({
    assignment_id: z.string().uuid().nullable().optional(),
    title: z.string().max(500).nullable().optional(),
    starts_at: isoDateTime,
    ends_at: isoDateTime,
  })
  .strict()
  .refine((data) => Date.parse(data.ends_at) > Date.parse(data.starts_at), {
    message: "ends_at must be after starts_at",
    path: ["ends_at"],
  });

export const timeBlockRangeSchema = z
  .object({
    start: isoDateTime,
    end: isoDateTime,
  })
  .refine((data) => Date.parse(data.end) > Date.parse(data.start), {
    message: "end must be after start",
    path: ["end"],
  });

export const timeBlockUpdateSchema = z
  .object({
    assignment_id: z.string().uuid().nullable().optional(),
    title: z.string().max(500).nullable().optional(),
    starts_at: isoDateTime.optional(),
    ends_at: isoDateTime.optional(),
    completed: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field is required",
  })
  .refine(
    (data) =>
      !data.starts_at ||
      !data.ends_at ||
      Date.parse(data.ends_at) > Date.parse(data.starts_at),
    { message: "ends_at must be after starts_at", path: ["ends_at"] },
  );

export const pomodoroStartSchema = z.object({
  assignment_id: z.string().uuid().nullish(),
  time_block_id: z.string().uuid().nullish(),
  duration_mins: z.number().int().positive().nullish(),
  type: z.string().min(1).max(50).nullish(),
});

export const pomodoroEndSchema = z.object({
  id: z.string().uuid(),
  completed: z.boolean().nullish(),
  minutes: z.number().int().positive().max(1440).nullish(),
});

const chatScopeItemSchema = z.object({
  id: z.string().max(64),
  title: z.string().max(500),
}).strict();

export const chatRequestSchema = z.object({
  message: z.string().trim().min(1).max(CHAT_MESSAGE_MAX_CHARS),
  noteId: z.string().max(64).optional(),
  noteTitle: z.string().max(500).optional(),
  noteIds: z.array(z.string().max(64)).max(100).optional(),
  folderIds: z.array(z.string().max(64)).max(100).optional(),
  selectedNotes: z.array(chatScopeItemSchema).max(100).optional(),
  selectedFolders: z.array(chatScopeItemSchema).max(100).optional(),
  // The browser sends `null` until the first session has been created.
  sessionId: z.string().max(64).nullable().optional(),
  history: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().max(20_000),
  }).strict()).max(20).optional(),
  stream: z.boolean().optional(),
  background: z.boolean().optional(),
  thinkingMode: z.enum(["off", "auto"]).optional(),
  useRag: z.boolean().optional(),
  clientDateTime: z.string().max(64).optional(),
}).strict();


type ValidationSuccess<T> = { success: true; data: T };
type ValidationFailure = { success: false; response: NextResponse };
type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure;

export function validateBody<T>(
  schema: ZodType<T>,
  data: unknown,
): ValidationResult<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = result.error.flatten().fieldErrors;
    const currentTraceId = getTraceId();
    return {
      success: false,
      response: NextResponse.json(
        {
          success: false,
          error: "Validation failed",
          details,
          validationErrors: details,
          traceId:
            currentTraceId === "no-trace" ? generateTraceId() : currentTraceId,
        },
        { status: 400 },
      ),
    };
  }
  return { success: true, data: result.data };
}

export const manualQuizCardSchema = z.object({
  front: z.string().trim().min(1).max(5000),
  back: z.string().trim().min(1).max(5000),
  sourceQuote: z.string().max(10000).optional(),
});
