import { describe, expect, it } from "vitest";
import {
  toFriendlyCanvasConnectError,
  toFriendlyCanvasError,
  toFriendlyCanvasLogMessage,
  toFriendlyChatError,
} from "@/lib/friendly-errors";

describe("friendly error helpers", () => {
  it("tells a first-time connect that Canvas rejected the token, not to reconnect", () => {
    const message = toFriendlyCanvasConnectError(
      "Canvas connection failed: Invalid or expired Canvas token",
    );
    expect(message).toContain("didn't accept that access token");
    expect(message).not.toContain("reconnect");
  });

  it("points a bad Canvas address at the login address", () => {
    expect(
      toFriendlyCanvasConnectError("Enter a valid HTTPS Canvas address without a port"),
    ).toContain("instructure.com");
    expect(
      toFriendlyCanvasConnectError("Canvas connection failed: Canvas API error: 404"),
    ).toContain("wasn't found at that address");
  });

  it("maps raw Canvas auth errors to reconnect guidance", () => {
    expect(toFriendlyCanvasError("invalid access token")).toContain(
      "reconnect Canvas",
    );
  });

  it("maps Canvas log warm-up errors to a warm-up message", () => {
    expect(toFriendlyCanvasLogMessage("marker service timeout")).toContain(
      "warming up",
    );
  });

  it("identifies locked and hidden Canvas files as restricted", () => {
    expect(
      toFriendlyCanvasLogMessage(
        "File is locked or hidden for this Canvas user",
      ),
    ).toContain("restricted");
  });

  it("maps backend chat config errors to unavailable message", () => {
    expect(toFriendlyChatError("LLM_API_KEY not configured")).toContain(
      "temporarily unavailable",
    );
  });

  it("tells a rate-limited or overloaded chat what happened instead of a generic error", () => {
    expect(toFriendlyChatError("Too many requests. Please try again later.")).toContain(
      "Wait a few minutes",
    );
    expect(
      toFriendlyChatError("Service temporarily unavailable. Please try again shortly."),
    ).toContain("AI is temporarily unavailable");
  });

  it("falls back to generic friendly message for unknown errors", () => {
    expect(toFriendlyChatError("socket exploded")).toBe(
      "Could not get a reply from AI Chat. Your earlier messages are still saved. Try sending your message again.",
    );
  });
});

it("explains inaccessible files and sections without a raw HTTP error", () => {
  expect(toFriendlyCanvasLogMessage("Canvas API error: 404")).toContain("Other files will continue");
  expect(toFriendlyCanvasLogMessage("Canvas API error: 410", true)).toContain("this section");
  expect(toFriendlyCanvasLogMessage("Canvas API rate limited")).toContain("Try this item again later");
  expect(toFriendlyCanvasLogMessage("Discovery did not finish")).toContain("stopped before this file");
});

it("says what is wrong with a file that cannot be read and what to do", () => {
  const unreadable = "Failed to load document (PDFium: Data format error).";
  expect(toFriendlyCanvasLogMessage(unreadable)).toContain("damaged or locked with a password");
  expect(toFriendlyCanvasLogMessage(`Vast Marker worker failed (500): ${unreadable}`)).toContain("Save an unlocked copy");
  expect(toFriendlyCanvasLogMessage("Canvas file exceeds CANVAS_MAX_FILE_BYTES (1 bytes): a.pdf")).toContain("too large");
  expect(toFriendlyCanvasLogMessage("No text: extraction returned no text")).toContain("No text was found");
});
