import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const NOTE = "22222222-2222-4222-8222-222222222222";
const opened: string[] = [];

vi.mock("@/lib/api-error", () => ({
  requireAuth: vi.fn(async () => ({ user_id: "11111111-1111-4111-8111-111111111111" })),
  requireValidId: (value: unknown) => {
    if (typeof value !== "string") throw new Error("bad id");
    return value;
  },
  tracedError: (message: string, status: number) =>
    new Response(JSON.stringify({ error: message }), { status }),
  withErrorHandler: (handler: (...args: unknown[]) => Promise<Response>) => handler,
}));

vi.mock("@/database/pgsql", () => ({ default: vi.fn() }));

vi.mock("@/lib/storage/init", () => ({
  getStorageProvider: () => ({
    getObjectStream: vi.fn(async (key: string) => {
      opened.push(key);
      const { ObjectNotFoundError } = await import("@/lib/storage/base");
      throw new ObjectNotFoundError();
    }),
  }),
}));

import sql from "@/database/pgsql";
import { GET } from "@/app/api/notes/[id]/assets/route";

describe("note asset reads", () => {
  beforeEach(() => {
    opened.length = 0;
    vi.mocked(sql).mockReset();
  });

  it("does not read another cached PDF from the shared import prefix", async () => {
    const other = `${"b".repeat(64)}.pdf`;
    vi.mocked(sql).mockImplementation(async (strings: TemplateStringsArray) => {
      const text = strings.join(" ");
      if (text.includes("FROM app.notes")) {
        return [{
          note_id: NOTE,
          s3_key: `imports/shared/${"a".repeat(64)}.pdf`,
          imported_file_cache_id: null,
        }];
      }
      return [];
    });

    const response = await GET(
      new NextRequest(`http://localhost/api/notes/${NOTE}/assets?name=${other}`),
      { params: Promise.resolve({ id: NOTE }) },
    );

    expect(response.status).toBe(404);
    expect(opened.some((key) => key === `imports/shared/${other}`)).toBe(false);
  });
});
