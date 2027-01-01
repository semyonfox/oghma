import { issueMessage } from "@/lib/user-message";
import { z } from "zod";
import { ApiError } from "@/lib/api-errors";
import { BodyTooLargeError, readBoundedBody } from "@/lib/http/bounded-body";

const MAX_BODY_BYTES = 4_000_000;

export async function readStudyBody<Schema extends z.ZodType>(
  request: Request,
  schema: Schema,
): Promise<z.output<Schema>> {
  let body: unknown;
  try {
    const bytes = await readBoundedBody(request, MAX_BODY_BYTES);
    if (!request.body) throw new ApiError(400, "A JSON body is required");
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof BodyTooLargeError)
      throw new ApiError(413, "This request is too large");
    throw new ApiError(400, "Invalid JSON body");
  }
  const result = schema.safeParse(body);
  if (!result.success)
    throw new ApiError(
      400,
      issueMessage(result.error, "Invalid study map data"),
    );
  return result.data;
}

export type StudyMapRouteContext = { params: Promise<{ id: string }> };
