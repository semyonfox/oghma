import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/database/pgsql", () => ({ default: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ validateSession: vi.fn() }));

import sql from "@/database/pgsql";
import { validateSession } from "@/lib/auth/session";
import { GET } from "@/app/api/ingestion-status/route";

const NOTE_ID = "11111111-1111-4111-8111-111111111111";

function request() {
  return new NextRequest(
    `http://localhost/api/ingestion-status?noteId=${NOTE_ID}`,
  );
}

describe("PDF ingestion status", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(sql).mockResolvedValue([] as never);
    vi.mocked(validateSession).mockResolvedValue({ user_id: "user-1" } as never);
  });

  it("reports a direct upload as pending until its companion exists", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([{
        status: "processing",
        chunks_stored: 0,
        created_at: "2026-09-24T12:00:00Z",
        updated_at: "2026-09-24T12:00:05Z",
      }] as never)
      .mockResolvedValueOnce([] as never);

    const response = await GET(request());
    const body = await response.json();

    expect(body.status).toBe("processing");
    expect(body.extractedNote).toBeNull();
  });

  it("reports an editable companion when indexing finishes", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([{ status: "done", chunks_stored: 2 }] as never)
      .mockResolvedValueOnce([{
        note_id: "22222222-2222-4222-8222-222222222222",
        title: "lecture.md",
        readable: true,
        folder_id: "33333333-3333-4333-8333-333333333333",
      }] as never);

    const response = await GET(request());
    const body = await response.json();

    expect(body.status).toBe("done");
    expect(body.extractedNote).toEqual({
      id: "22222222-2222-4222-8222-222222222222",
      title: "lecture.md",
    });
    expect(body.folderId).toBe("33333333-3333-4333-8333-333333333333");
  });

  it("does not show an older companion while a new job is processing", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([{ status: "processing", chunks_stored: 0 }] as never)
      .mockResolvedValueOnce([{
        note_id: "22222222-2222-4222-8222-222222222222",
        title: "lecture.md",
        readable: true,
        folder_id: null,
      }] as never);

    const response = await GET(request());
    const body = await response.json();

    expect(body.status).toBe("processing");
    expect(body.extractedNote).toBeNull();
  });

  it("reports a restricted Canvas PDF as failed without losing its source", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([{ status: "forbidden" }] as never)
      .mockResolvedValueOnce([] as never);

    const response = await GET(request());
    const body = await response.json();

    expect(body.status).toBe("failed");
    expect(body.extractedNote).toBeNull();
  });

  it("says why a finished or failed import has nothing to read", async () => {
    const read = async (row: Record<string, string>) => {
      vi.mocked(sql).mockResolvedValueOnce([row] as never).mockResolvedValueOnce([] as never);
      return (await GET(request())).json();
    };
    expect(await read({ status: "failed", error: "Failed to load document (PDFium: Incorrect password error)." }))
      .toMatchObject({ status: "failed", problem: "unreadable" });
    expect(await read({ status: "done", error: "No text: no converter available" }))
      .toMatchObject({ status: "done", problem: "no_text" });
    expect(await read({ status: "pending", error: "Failed to load document" })).toMatchObject({ problem: null });
  });

  it("reports an older file with no text even when no import job survives", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([{ no_text: true }] as never);

    expect(await (await GET(request())).json()).toMatchObject({
      status: "done", problem: "no_text", extractedNote: null,
    });
  });

  it("does not present an empty companion as readable text", async () => {
    vi.mocked(sql)
      .mockResolvedValueOnce([{ status: "done", chunks_stored: 0 }] as never)
      .mockResolvedValueOnce([{ note_id: "empty", title: "scan.md", readable: false }] as never)
      .mockResolvedValueOnce([{ no_text: true }] as never);

    expect(await (await GET(request())).json()).toMatchObject({
      status: "done", problem: "no_text", extractedNote: null,
    });
  });

  it("does not read another user's note without a session", async () => {
    vi.mocked(validateSession).mockResolvedValue(null);

    const response = await GET(request());

    expect(response.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });
});
