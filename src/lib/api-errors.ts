// safe domain errors shared by HTTP handlers and background workers
// kept apart from api-error.ts, which imports auth/session, because session
// itself throws ApiError and merging the two would create an import cycle
export class ApiError extends Error {
  constructor(
    public statusCode: number,
    public userMessage: string,
    public internalDetails?: string,
  ) {
    super(userMessage);
    this.name = "ApiError";
  }
}

/** the user's own input or account caused it and they were told why, so it is a log line and not a crash report */
export function isExpectedFailure(error: unknown): boolean {
  if (error instanceof ApiError) return error.statusCode < 500;
  if (!(error instanceof Error)) return false;
  // the AI SDK wraps the last failure once an earlier attempt was retried
  return isExpectedFailure("lastError" in error ? error.lastError : error.cause);
}
