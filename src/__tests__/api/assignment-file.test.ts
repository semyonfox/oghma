import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  session: async () => ({ user_id: "123e4567-e89b-42d3-a456-426614174002" }),
}));
vi.mock("@/lib/rate-limiter", () => ({ checkRateLimit: async () => null }));
vi.mock("@/database/pgsql", () => ({ default: async () => [] }));
vi.mock("@/lib/auth/session", () => ({ validateSession: mocks.session, validateSessionLite: mocks.session }));
vi.mock("@/lib/logger", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/canvas/credentials", () => ({
  loadCanvasCredentials: async () => ({ domain: "school.instructure.com", token: "test-token" }),
}));
vi.mock("@/lib/canvas/safe-fetch", () => ({ safeCanvasFetch: mocks.fetch }));
import { GET } from "@/app/api/canvas/coursework/assignment/file/route";

const canvas = "https://school.instructure.com";
const link = (id: string) => `${canvas}/files/${id}/download?verifier=secret`;
const attachment = (id: string, name: string, type: string) => ({ id, display_name: name, "content-type": type, url: link(id) });
const own = { assignment_id: "456", user_id: "19" };
let answers: Record<string, () => Response>;

function open(params: string) {
  return GET(
    new NextRequest(
      `http://localhost/api/canvas/coursework/assignment/file?domain=school.instructure.com&courseId=123&assignmentId=456&${params}`,
    ),
  );
}
const fetched = () => mocks.fetch.mock.calls.map(([url]) => String(url));

describe("assignment files", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const api = `${canvas}/api/v1/courses/123`;
    answers = {
      [`${api}/assignments/456?`]: () =>
        Response.json({ id: "456", name: "Poster", description: '<a href="/courses/123/files/10">Brief</a><a href="/files/11">Page</a>' }),
      [`${api}/files/10`]: () => Response.json(attachment("10", "Bríef (1).pdf", "application/pdf")),
      [`${api}/files/11`]: () => Response.json(attachment("11", "page.html", "text/html")),
      [`${api}/assignments/456/submissions/self`]: () =>
        Response.json({
          ...own,
          attempt: 2,
          attachments: [attachment("21", "drawing.svg", "image/svg+xml")],
          submission_history: [
            { ...own, attempt: 1, attachments: [attachment("20", "Main.java", "application/octet-stream")] },
            { assignment_id: "456", user_id: "99", attempt: 1, attachments: [attachment("30", "other.pdf", "application/pdf")] },
          ],
        }),
      [`${canvas}/files/`]: () => new Response("file bytes"),
    };
    mocks.fetch.mockImplementation(async (url: string) => {
      const match = Object.keys(answers).find((prefix) => url.startsWith(prefix));
      return match ? answers[match]() : new Response(null, { status: 404 });
    });
  });

  it("shows a file from the brief without giving away its Canvas address", async () => {
    const response = await open("fileId=10");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("file bytes");
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe("inline; filename*=UTF-8''Br%C3%ADef%20%281%29.pdf");
    expect(JSON.stringify([...response.headers])).not.toMatch(/secret|test-token|instructure/);
  });

  it("only opens files of this assignment and this student's attempt", async () => {
    for (const params of ["fileId=12", "fileId=20", "fileId=10&attempt=1", "fileId=20&attempt=2", "fileId=30&attempt=1"]) {
      expect((await open(params)).status, params).toBe(404);
    }
    expect((await open("fileId=../10")).status).toBe(400);
    expect(fetched().filter((url) => url.includes("verifier"))).toEqual([]);
    expect((await open("fileId=20&attempt=1")).status).toBe(200);
  });

  it("never serves a file as a page the browser would run", async () => {
    const page = await open("fileId=11");
    expect(page.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    const drawing = await open("fileId=21&attempt=2");
    expect(drawing.headers.get("content-type")).toBe("application/octet-stream");
    expect(drawing.headers.get("content-disposition")).toMatch(/^attachment/);
    expect((await open("fileId=10&download=1")).headers.get("content-disposition")).toMatch(/^attachment/);
  });

  it("says why Canvas will not give the file", async () => {
    const file = `${canvas}/api/v1/courses/123/files/10`;
    answers[file] = () => Response.json({ ...attachment("10", "Brief.pdf", "application/pdf"), locked_for_user: true });
    expect((await open("fileId=10")).status).toBe(403);
    answers[file] = () => new Response(null, { status: 404 });
    expect(await (await open("fileId=10")).json()).toMatchObject({ error: "Your lecturer has removed this file from Canvas." });
    answers[file] = () => Response.json(attachment("10", "Brief.pdf", "application/pdf"));
    answers[`${canvas}/files/`] = () => new Response("x", { headers: { "content-length": "999999999999" } });
    expect((await open("fileId=10")).status).toBe(413);
  });
});
