import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ sql: vi.fn(), auth: vi.fn(), credentials: vi.fn(), assignment: vi.fn(), fetch: vi.fn() }));
vi.mock("@/database/pgsql", () => ({ default: mocks.sql }));
vi.mock("@/lib/auth/session", () => ({ validateSession: mocks.auth, validateSessionLite: mocks.auth }));
vi.mock("@/lib/logger", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/canvas/credentials", () => ({ loadCanvasCredentials: mocks.credentials }));
vi.mock("@/lib/canvas/safe-fetch", () => ({
  safeCanvasFetch: (
    url: string,
    headers: Record<string, string>,
    _followFileRedirects: boolean,
    request: RequestInit,
  ) => fetch(url, { ...request, headers, redirect: "manual" }),
}));
vi.mock("@/lib/canvas/client", () => ({ CanvasClient: class {
  baseUrl = "https://school.instructure.com/api/v1";
  token = "test-token";
  getAssignment = mocks.assignment;
} }));
import { GET, POST } from "@/app/api/assignments/[id]/canvas/route";
const id = "123e4567-e89b-42d3-a456-426614174001";
const userId = "123e4567-e89b-42d3-a456-426614174002";
const context = { params: Promise.resolve({ id }) };
const canvasRow = { canvas_course_id: "123", canvas_assignment_id: "456", canvas_domain: "school.instructure.com" };
function request(body: unknown) {
  return new NextRequest(`http://localhost/api/assignments/${id}/canvas`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
}
describe("Canvas assignment submissions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", mocks.fetch);
    mocks.auth.mockResolvedValue({ user_id: userId, email: "student@example.com" });
    mocks.sql.mockResolvedValue([canvasRow]);
    mocks.credentials.mockResolvedValue({ domain: "school.instructure.com", token: "test-token" });
    mocks.assignment.mockResolvedValue({ data: { id: "456", name: "Essay", submission_types: ["online_text_entry", "online_url"] } });
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ id: "789", workflow_state: "submitted" }), { status: 201 }));
  });
  afterEach(() => vi.unstubAllGlobals());
  it("returns details without credentials and scopes the lookup to the user", async () => {
    const response = await GET(new NextRequest(`http://localhost/api/assignments/${id}/canvas`), context);
    expect(await response.json()).toEqual({ url: "https://school.instructure.com/courses/123/assignments/456", description: null, types: ["online_text_entry", "online_url"], locked: false, submittedAt: null });
    expect(mocks.sql.mock.calls[0]).toContain(userId);
  });
  it("does not access Canvas for another user's or missing assignment", async () => {
    mocks.sql.mockResolvedValue([]);
    expect((await POST(request({ type: "online_text_entry", content: "Essay" }), context)).status).toBe(404);
    expect(mocks.credentials).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it.each(["other-school.instructure.com", null])("blocks opening and submitting a row from %s", async (canvas_domain) => {
    mocks.sql.mockResolvedValue([{ ...canvasRow, canvas_domain }]);
    const details = await GET(new NextRequest(`http://localhost/api/assignments/${id}/canvas`), context);
    const submission = await POST(request({ type: "online_text_entry", content: "Essay" }), context);

    expect(details.status).toBe(409);
    expect(submission.status).toBe(409);
    expect(await submission.json()).toMatchObject({ error: expect.stringMatching(/reconnect.*sync assignments/i) });
    expect(mocks.assignment).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.sql.mock.calls.some(([query]) => query.join("").includes("UPDATE app.assignments"))).toBe(false);
  });
  it.each([
    { type: "online_url", content: "javascript:alert(1)" },
    { type: "online_text_entry", content: "   " },
    { type: "online_upload", content: "123" },
  ])("rejects invalid input %j", async body => {
    expect((await POST(request(body), context)).status).toBe(400);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("rechecks the accepted type before sending", async () => {
    mocks.assignment.mockResolvedValue({ data: { submission_types: ["online_upload"] } });
    expect((await POST(request({ type: "online_text_entry", content: "Essay" }), context)).status).toBe(400);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("rejects locked assignments", async () => {
    mocks.assignment.mockResolvedValue({ data: { locked_for_user: true, submission_types: ["online_text_entry"] } });
    expect((await POST(request({ type: "online_text_entry", content: "Essay" }), context)).status).toBe(409);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("submits text as escaped HTML to the stored assignment", async () => {
    expect((await POST(request({ type: "online_text_entry", content: "a < b\n& c" }), context)).status).toBe(200);
    expect(mocks.fetch).toHaveBeenCalledWith("https://school.instructure.com/api/v1/courses/123/assignments/456/submissions", expect.objectContaining({ method: "POST", body: JSON.stringify({ submission: { submission_type: "online_text_entry", body: "<p>a &lt; b<br>&amp; c</p>" } }) }));
    expect(mocks.fetch.mock.calls[0][1].redirect).toBe("manual");
  });
  it("submits a website URL", async () => {
    expect((await POST(request({ type: "online_url", content: "https://example.com/work" }), context)).status).toBe(200);
    expect(mocks.fetch.mock.calls[0][1].body).toBe(JSON.stringify({ submission: { submission_type: "online_url", url: "https://example.com/work" } }));
  });
  it("marks the tracker row submitted once Canvas confirms", async () => {
    expect((await POST(request({ type: "online_text_entry", content: "Essay" }), context)).status).toBe(200);
    const update = mocks.sql.mock.calls.find(([query]) => query.join("").includes("UPDATE app.assignments"));
    expect(update?.[0].join("")).toContain("status = 'done'");
    expect(update).toEqual(expect.arrayContaining([id, userId]));
  });
  it("still reports success when only the tracker update fails", async () => {
    mocks.sql
      .mockResolvedValueOnce([canvasRow])
      .mockRejectedValueOnce(new Error("db down"));
    expect((await POST(request({ type: "online_text_entry", content: "Essay" }), context)).status).toBe(200);
  });
  it("does not mark the tracker when Canvas rejects the submission", async () => {
    mocks.fetch.mockResolvedValue(new Response("{}", { status: 400 }));
    expect((await POST(request({ type: "online_text_entry", content: "Essay" }), context)).status).toBe(502);
    expect(mocks.sql.mock.calls.some(([query]) => query.join("").includes("UPDATE"))).toBe(false);
  });
  it("asks the user to reconnect when the stored token is revoked", async () => {
    mocks.assignment.mockResolvedValue({ data: null, forbidden: false, unauthorized: true, error: "Invalid or expired Canvas token" });
    const response = await GET(new NextRequest(`http://localhost/api/assignments/${id}/canvas`), context);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("Reconnect Canvas") });
  });
  it("does not retry a write after a lost response", async () => {
    mocks.fetch.mockRejectedValue(new Error("connection lost"));
    const response = await POST(request({ type: "online_text_entry", content: "Essay" }), context);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("Check Canvas") });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
});
