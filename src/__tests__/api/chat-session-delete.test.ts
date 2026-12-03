import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const sqlMock = vi.hoisted(() => vi.fn());
const loadGenerationMock = vi.hoisted(() => vi.fn());
const requestCancelMock = vi.hoisted(() => vi.fn());
const cancelMock = vi.hoisted(() => vi.fn());
const revokeMock = vi.hoisted(() => vi.fn());

vi.mock("@/database/pgsql", () => ({ default: sqlMock }));
vi.mock("@/lib/api-error", () => ({
  ApiError: class ApiError extends Error {},
  withErrorHandler: (handler: unknown) => handler,
  requireAuth: vi.fn().mockResolvedValue({
    user_id: "22222222-2222-2222-2222-222222222222",
  }),
  requireValidId: (value: unknown) => value,
  tracedError: (message: string, status: number) =>
    Response.json({ error: message }, { status }),
}));
vi.mock("@/lib/chat/generation-store", () => ({
  cancelChatGeneration: cancelMock,
  loadOwnedChatGeneration: loadGenerationMock,
  requestChatGenerationCancel: requestCancelMock,
  revokeChatGeneration: revokeMock,
}));

import { DELETE, GET } from "@/app/api/chat/sessions/[id]/route";

const sessionId = "11111111-1111-1111-1111-111111111111";

describe("GET /api/chat/sessions/[id]", () => {
  it.each(["", "%%%", Buffer.from('{"id":"bad"}').toString("base64url")])(
    "rejects an invalid cursor before querying the session",
    async (cursor) => {
      sqlMock.mockClear();
      const response = await GET(
        new NextRequest(`http://localhost/api/chat/sessions/${sessionId}?${new URLSearchParams({ cursor })}`),
        { params: Promise.resolve({ id: sessionId }) },
      );
      expect(response.status).toBe(400);
      expect(sqlMock).not.toHaveBeenCalled();
    },
  );
});

describe("DELETE /api/chat/sessions/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sqlMock.mockResolvedValue([]);
    cancelMock.mockResolvedValue(false);
  });

  it("deletes an idle session immediately", async () => {
    sqlMock
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: sessionId }]);

    const response = await DELETE(
      new NextRequest(`http://localhost/api/chat/sessions/${sessionId}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: sessionId }) },
    );

    expect(response.status).toBe(200);
    expect(requestCancelMock).not.toHaveBeenCalled();
    const deleteQuery = (sqlMock.mock.calls[1]?.[0] as readonly string[]).join(
      "?",
    );
    expect(deleteQuery).toContain("DELETE FROM app.chat_messages");
    expect(deleteQuery).toContain("DELETE FROM app.chat_sessions");
  });

  it("waits for an active generation to cancel before deleting", async () => {
    const generationId = "33333333-3333-3333-3333-333333333333";
    sqlMock
      .mockResolvedValueOnce([{ id: generationId }])
      .mockResolvedValueOnce([{ id: sessionId }]);
    loadGenerationMock.mockResolvedValueOnce({
      id: generationId,
      status: "cancelled",
    });

    const response = await DELETE(
      new NextRequest(`http://localhost/api/chat/sessions/${sessionId}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: sessionId }) },
    );

    expect(response.status).toBe(200);
    expect(requestCancelMock).toHaveBeenCalledWith(generationId);
    expect(loadGenerationMock).toHaveBeenCalledWith(
      generationId,
      "22222222-2222-2222-2222-222222222222",
    );
  });

  it("settles queued or orphaned generations without waiting on a worker", async () => {
    const generationId = "33333333-3333-3333-3333-333333333333";
    sqlMock
      .mockResolvedValueOnce([{ id: generationId }])
      .mockResolvedValueOnce([{ id: sessionId }]);
    cancelMock.mockResolvedValueOnce(true);

    const response = await DELETE(
      new NextRequest(`http://localhost/api/chat/sessions/${sessionId}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: sessionId }) },
    );

    expect(response.status).toBe(200);
    expect(cancelMock).toHaveBeenCalledWith(generationId);
    expect(requestCancelMock).not.toHaveBeenCalled();
    expect(loadGenerationMock).not.toHaveBeenCalled();
  });

  it("still deletes when Redis cannot carry the stop flag to a live worker", async () => {
    const generationId = "33333333-3333-3333-3333-333333333333";
    sqlMock
      .mockResolvedValueOnce([{ id: generationId }])
      .mockResolvedValueOnce([{ id: sessionId }]);
    requestCancelMock.mockRejectedValueOnce(new Error("Redis unavailable"));
    revokeMock.mockResolvedValueOnce(true);

    const response = await DELETE(
      new NextRequest(`http://localhost/api/chat/sessions/${sessionId}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: sessionId }) },
    );

    expect(response.status).toBe(200);
    expect(revokeMock).toHaveBeenCalledWith(generationId);
    expect(loadGenerationMock).not.toHaveBeenCalled();
    const deleteQuery = (sqlMock.mock.calls[1]?.[0] as readonly string[]).join("?");
    expect(deleteQuery).toContain("DELETE FROM app.chat_sessions");
  });
});
