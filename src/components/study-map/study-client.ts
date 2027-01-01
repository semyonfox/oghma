"use client";

import { userMessage } from "@/lib/user-message";
import { z } from "zod";

export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function messageFor(error: unknown): string {
  return userMessage(error, "The request could not be completed. Try again.");
}

export async function requestJson(
  url: string,
  options?: RequestInit,
): Promise<unknown> {
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    ...options,
    headers: {
      ...(options?.body ? { "Content-Type": "application/json" } : {}),
      ...options?.headers,
    },
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const failure = z.object({ error: z.string() }).safeParse(data);
    throw new RequestError(
      failure.success
        ? failure.data.error
        : "Could not reach your study map right now. Your saved topics are safe. Check your connection and try again.",
      response.status,
    );
  }
  return data;
}
