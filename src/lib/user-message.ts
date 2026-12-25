import { captureException } from "@sentry/core";
import { ZodError } from "zod";

/**
 * The text to show for a failure. Only errors thrown with a plain `Error` name
 * were written for people. Validation, parsing and network errors carry
 * technical text, so they get the fallback instead.
 */
export function userMessage(error: unknown, fallback: string): string {
  if (error instanceof ZodError) {
    console.error("response did not match its schema", error.issues);
    captureException(error);
    return fallback;
  }
  return error instanceof Error && error.name === "Error" && error.message
    ? error.message
    : fallback;
}

/** zod's own wording is for developers, only messages from a refine were written by us */
export function issueMessage(error: ZodError, fallback: string): string {
  const issue = error.issues[0];
  return issue?.code === "custom" ? issue.message : fallback;
}
