import { expect, it, vi } from "vitest";
import { z } from "zod";
import { issueMessage, userMessage } from "@/lib/user-message";

it("never shows validation or parsing text to people", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const invalid = z.object({ topicCount: z.number() }).safeParse({});
  if (invalid.success) throw new Error("expected a failure");

  expect(userMessage(invalid.error, "Try again.")).toBe("Try again.");
  expect(issueMessage(invalid.error, "Check the details.")).toBe("Check the details.");
  expect(userMessage(new SyntaxError("Unexpected token <"), "Try again.")).toBe("Try again.");
});

it("keeps messages we wrote", () => {
  const invalid = z.string().refine(() => false, "Choose two different cards").safeParse("");
  if (invalid.success) throw new Error("expected a failure");

  expect(issueMessage(invalid.error, "Check the details.")).toBe("Choose two different cards");
  expect(userMessage(new Error("Study map not found"), "Try again.")).toBe("Study map not found");
});
