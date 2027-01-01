import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { submissionDetails, submissionReceipt } from "@/lib/canvas/submission";

const mocks = vi.hoisted(() => ({ sql: vi.fn(), auth: vi.fn(), credentials: vi.fn(), assignment: vi.fn(), record: vi.fn(), fetch: vi.fn(), claim: vi.fn(), release: vi.fn(), savePledge: vi.fn(), pledgeSent: vi.fn(), pledgeRefused: vi.fn() }));
vi.mock("@/lib/canvas/pledge-records", () => ({ savePledge: mocks.savePledge, markPledgeSent: mocks.pledgeSent, markPledgeRefused: mocks.pledgeRefused, listPledges: async () => [] }));
vi.mock("@/lib/rate-limiter", () => ({ checkRateLimit: async () => null }));
vi.mock("@/lib/redis", () => ({ ensureRedisReady: async () => true, redis: { set: mocks.claim, del: mocks.release } }));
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
  getPath = mocks.record;
} }));
import { GET, POST } from "@/app/api/assignments/[id]/canvas/route";
import { GET as liveDetails, POST as liveSubmit } from "@/app/api/canvas/coursework/assignment/route";
const id = "123e4567-e89b-42d3-a456-426614174001";
const userId = "123e4567-e89b-42d3-a456-426614174002";
const pledgeId = "123e4567-e89b-42d3-a456-426614174009";
const context = { params: Promise.resolve({ id }) };
const canvasRow = { canvas_course_id: "123", canvas_assignment_id: "456", canvas_domain: "school.instructure.com" };
const assignment = { id: "456", name: "Essay", submission_types: ["online_text_entry", "online_url"], can_submit: true };
const original = { assignment_id: "456", user_id: "19", attempt: null, workflow_state: "unsubmitted" };
const receipt = { ...original, id: "789", attempt: 1, submitted_at: "2026-10-04T10:32:12Z", workflow_state: "submitted", submission_type: "online_text_entry" };
const endpoint = `http://localhost/api/assignments/${id}/canvas`;
const liveEndpoint = "http://localhost/api/canvas/coursework/assignment?domain=school.instructure.com&courseId=123&assignmentId=456";
let reviewKey: string;
async function review() {
  const response = await GET(new NextRequest(endpoint), context);
  const details = submissionDetails.parse(await response.json());
  reviewKey = details.reviewKey;
  return details;
}
function request(body: unknown) {
  return new NextRequest(endpoint, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", "X-Assignment-Review": reviewKey } });
}
function upload(...names: string[]) {
  const body = new FormData();
  for (const name of names) body.append("files", new File(["work"], name, { type: "application/pdf" }));
  return new NextRequest(endpoint, { method: "POST", body, headers: { "X-Assignment-Review": reviewKey } });
}
describe("Canvas assignment submissions", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", mocks.fetch);
    const claimed = new Set<string>();
    mocks.claim.mockImplementation(async (key: string, _value: string, _expiry: string, _seconds: number, condition: string) => {
      if (condition === "NX" && claimed.has(key)) return null;
      claimed.add(key);
      return "OK";
    });
    mocks.release.mockImplementation(async (key: string) => Number(claimed.delete(key)));
    mocks.savePledge.mockImplementation(async (_loaded: unknown, _name: string, pledge: string) => ({ id: pledgeId, pledge, acceptedAt: "2026-10-04T10:32:00.000Z", outcome: "unclear", attempt: null }));
    mocks.pledgeSent.mockResolvedValue(undefined);
    mocks.pledgeRefused.mockResolvedValue(undefined);
    mocks.auth.mockResolvedValue({ user_id: userId, email: "student@example.com" });
    mocks.sql.mockResolvedValue([canvasRow]);
    mocks.credentials.mockResolvedValue({ domain: "school.instructure.com", token: "test-token" });
    mocks.assignment.mockResolvedValue({ data: assignment });
    mocks.record.mockResolvedValue({ data: original });
    mocks.fetch.mockResolvedValue(Response.json(receipt, { status: 201 }));
    await review();
    vi.clearAllMocks();
  });
  afterEach(() => vi.unstubAllGlobals());
  it("returns details without credentials and scopes the lookup to the user", async () => {
    const response = await GET(new NextRequest(`http://localhost/api/assignments/${id}/canvas`), context);
    const body = await response.json();
    expect(body).toMatchObject({ url: "https://school.instructure.com/courses/123/assignments/456", description: null, types: ["online_text_entry", "online_url"], restriction: null, attempt: 0 });
    expect(JSON.stringify(body)).not.toContain("test-token");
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
    mocks.assignment.mockResolvedValue({ data: { ...assignment, submission_types: ["online_upload"] } });
    await review();
    expect((await POST(request({ type: "online_text_entry", content: "Essay" }), context)).status).toBe(400);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("rejects locked assignments", async () => {
    mocks.assignment.mockResolvedValue({ data: { ...assignment, locked_for_user: true } });
    expect((await POST(request({ type: "online_text_entry", content: "Essay" }), context)).status).toBe(409);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("submits text as escaped HTML to the stored assignment", async () => {
    expect((await POST(request({ type: "online_text_entry", content: "a < b\n& c" }), context)).status).toBe(200);
    expect(mocks.fetch).toHaveBeenCalledWith("https://school.instructure.com/api/v1/courses/123/assignments/456/submissions", expect.objectContaining({ method: "POST", body: JSON.stringify({ submission: { submission_type: "online_text_entry", body: "<p>a &lt; b<br>&amp; c</p>" } }) }));
    expect(mocks.fetch.mock.calls[0][1].redirect).toBe("manual");
  });
  it("sends reviewed Markdown without raw HTML, embedded resources or private note links", async () => {
    const content = [
      "## Results",
      "A **fair** schedule with `a < 0 && b > 1`.",
      "[Lecture](/notes/private) and [paper](https://example.edu/paper)",
      "![diagram](https://example.edu/tracking.gif) <iframe src='/private'></iframe>",
      "[bad](javascript:alert(1))",
    ].join("\n\n");
    const response = await POST(request({ type: "online_text_entry", format: "markdown", content }), context);
    expect(response.status).toBe(200);
    const { submission } = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(submission.body).toContain("<h2>Results</h2>");
    expect(submission.body).toContain("<strong>fair</strong>");
    expect(submission.body).toContain("<code>a &lt; 0 &amp;&amp; b &gt; 1</code>");
    expect(submission.body).toContain("Lecture");
    expect(submission.body).toContain('href="https://example.edu/paper"');
    expect(submission.body).not.toMatch(/<img|<iframe|javascript:|tracking.gif|\/notes\/private/);
  });
  it("hands in source lines that nothing links to", async () => {
    const content = "As [Byrne][1] says.\n\n[1]: https://example.edu/linked\n[2]: https://example.edu/source\n[//]: # (redo this bit)";
    await POST(request({ type: "online_text_entry", format: "markdown", content }), context);
    const { submission } = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(submission.body).toContain("<p>[2]: https://example.edu/source</p>");
    expect(submission.body).not.toMatch(/\[1\]:|redo this bit/);
  });
  it("does not use an attempt when only an empty image remains after formatting", async () => {
    const response = await POST(
      request({ type: "online_text_entry", format: "markdown", content: "![](/notes/diagram.png)" }),
      context,
    );
    expect(response.status).toBe(400);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("submits a website URL", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ ...receipt, submission_type: "online_url" }));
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
  it("passes on why Canvas refused and lets the student send again", async () => {
    mocks.fetch.mockResolvedValueOnce(Response.json({ errors: [{ message: "Submissions are <b>paused</b>" }] }, { status: 400 }));
    const refused = await POST(request({ type: "online_text_entry", content: "Essay" }), context);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ code: "canvas_rejected", reason: "Submissions are paused" });
    expect(mocks.sql.mock.calls.some(([query]) => query.join("").includes("UPDATE"))).toBe(false);
    expect((await POST(request({ type: "online_text_entry", content: "Essay" }), context)).status).toBe(200);
  });
  it("only submits once the pledge the student saw is accepted", async () => {
    mocks.assignment.mockResolvedValue({ data: { ...assignment, academic_integrity_pledge: "This is my own work" } });
    expect(await review()).toMatchObject({ pledge: "This is my own work", restriction: null });
    const send = (accepted?: string) => {
      const post = request({ type: "online_text_entry", content: "Essay" });
      if (accepted) post.headers.set("X-Pledge-Accepted", accepted);
      return POST(post, context);
    };
    expect((await send()).status).toBe(400);
    expect((await send("false")).status).toBe(400);
    mocks.assignment.mockResolvedValue({ data: { ...assignment, academic_integrity_pledge: "New wording" } });
    expect((await send("true")).status).toBe(409);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.savePledge).not.toHaveBeenCalled();
    await review();
    expect((await send("true")).status).toBe(200);
  });
  it.each([
    ["sent", () => Response.json(receipt), 200],
    ["refused", () => Response.json({ message: "Closed" }, { status: 403 }), 422],
    ["unclear", () => { throw new Error("connection lost"); }, 502],
  ] as const)("saves the pledge before sending and records it as %s", async (outcome, reply, status) => {
    mocks.assignment.mockResolvedValue({ data: { ...assignment, academic_integrity_pledge: "This is my own work" } });
    await review();
    mocks.fetch.mockImplementation(async () => {
      expect(mocks.savePledge).toHaveBeenCalledWith(expect.objectContaining({ userId, assignmentId: "456" }), "Essay", "This is my own work");
      return reply();
    });
    const post = request({ type: "online_text_entry", content: "Essay" });
    post.headers.set("X-Pledge-Accepted", "true");
    const response = await POST(post, context);
    expect(response.status).toBe(status);
    expect(mocks.pledgeSent.mock.calls).toEqual(outcome === "sent" ? [[pledgeId, userId, 1, "789"]] : []);
    expect(mocks.pledgeRefused.mock.calls).toEqual(outcome === "refused" ? [[pledgeId, userId]] : []);
    if (outcome === "sent") expect(submissionReceipt.parse(await response.json()).pledge).toMatchObject({ outcome: "sent", attempt: 1 });
  });
  it("sends nothing when the pledge cannot be saved, and allows another try", async () => {
    mocks.assignment.mockResolvedValue({ data: { ...assignment, academic_integrity_pledge: "This is my own work" } });
    await review();
    const send = () => {
      const post = request({ type: "online_text_entry", content: "Essay" });
      post.headers.set("X-Pledge-Accepted", "true");
      return POST(post, context);
    };
    mocks.savePledge.mockRejectedValueOnce(new Error("db down"));
    const response = await send();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "pledge_not_saved" });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect((await send()).status).toBe(200);
  });
  it("asks the user to reconnect when the stored token is revoked", async () => {
    mocks.assignment.mockResolvedValue({ data: null, forbidden: false, unauthorized: true, error: "Invalid or expired Canvas token" });
    const response = await GET(new NextRequest(`http://localhost/api/assignments/${id}/canvas`), context);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("Reconnect Canvas") });
  });
  it("says when work is marked but not released, without passing on the mark", async () => {
    mocks.record.mockResolvedValue({ data: { ...receipt, workflow_state: "graded", posted_at: null, score: 15, grade: "15", graded_at: "2026-10-09T09:00:00Z" } });
    const { assignment: { submission }, history } = await review();
    expect(submission).toMatchObject({ unreleased: true, score: null, grade: null });
    expect(history[0]).toMatchObject({ score: null, grade: null });
    mocks.record.mockResolvedValue({ data: { ...receipt, posted_at: null } });
    expect((await review()).assignment.submission?.unreleased).toBe(false);
  });
  it("tells a removed assignment apart from a failed load", async () => {
    mocks.assignment.mockResolvedValue({ data: null, forbidden: false, error: "Canvas API error: 404" });
    expect((await GET(new NextRequest(endpoint), context)).status).toBe(404);
    mocks.assignment.mockResolvedValue({ data: null, forbidden: false, error: "Canvas API error: 500" });
    expect((await GET(new NextRequest(endpoint), context)).status).toBe(502);
  });
  it("does not retry a write after a lost response", async () => {
    mocks.fetch.mockRejectedValue(new Error("connection lost"));
    const response = await POST(request({ type: "online_text_entry", content: "Essay" }), context);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("Check Canvas") });
    expect((await POST(request({ type: "online_text_entry", content: "Essay" }), context)).status).toBe(409);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("only sends one attempt when two tabs confirm the same review together", async () => {
    mocks.fetch.mockImplementation(async () => Response.json(receipt, { status: 201 }));
    const body = { type: "online_text_entry", content: "Essay" };
    const results = await Promise.all([
      POST(request(body), context),
      liveSubmit(new NextRequest(liveEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Assignment-Review": reviewKey },
        body: JSON.stringify(body),
      })),
    ]);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(results.map((response) => response.status).sort()).toEqual([200, 409]);
  });

  it("uses the same review for unsynced work and keeps it bound to the connected institution", async () => {
    mocks.sql.mockResolvedValue([]);
    const details = submissionDetails.parse(await (await liveDetails(new NextRequest(liveEndpoint))).json());
    expect(details.trackerId).toBeNull();
    const post = (url: string) => liveSubmit(new NextRequest(url, {
      method: "POST", body: JSON.stringify({ type: "online_text_entry", content: "Essay" }),
      headers: { "X-Assignment-Review": details.reviewKey, "Content-Type": "application/json" },
    }));
    expect((await post(liveEndpoint.replace("school.", "elsewhere."))).status).toBe(409);
    expect((await post(liveEndpoint.replace("456", "1%2F2"))).status).toBe(400);
    const response = await post(liveEndpoint);
    expect(submissionReceipt.parse(await response.json()).receipt.attempt).toBe(1);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.sql.mock.calls.some(([query]) => query.join("").includes("UPDATE"))).toBe(false);
  });

  it("checks a reviewed attempt again and uses the new Canvas timestamp on resubmission", async () => {
    mocks.record.mockResolvedValue({ data: { ...receipt, extra_attempts: 1, redo_request: true } });
    mocks.assignment.mockResolvedValue({ data: { ...assignment, allowed_attempts: 1 } });
    const send = () => POST(request({ type: "online_text_entry", content: "Revision" }), context);
    expect((await send()).status).toBe(409);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(await review()).toMatchObject({ attempt: 1, allowedAttempts: 2, restriction: null });
    const submitted = "2026-10-06T15:40:00Z";
    mocks.fetch.mockResolvedValue(Response.json({ ...receipt, attempt: 2, submitted_at: submitted }));
    expect(submissionReceipt.parse(await (await send()).json()).receipt).toMatchObject({ attempt: 2, submittedAt: submitted });
    const update = mocks.sql.mock.calls.find(([query]) => query.join("").includes("UPDATE app.assignments"));
    expect(update).toContain(submitted);
  });

  it.each([
    [{ can_submit: false }, "unavailable"],
    [{ academic_integrity_pledge: "I agree", group_category_id: 44 }, "group"],
    [{ group_category_id: 44 }, "group"],
    [{ turnitin_enabled: true }, "external"],
    [{ require_lockdown_browser: true }, "external"],
    [{ allowed_attempts: 1 }, "attempts"],
    [{ lock_at: "2020-04-04T12:00:00Z" }, "closed"],
  ] as const)("hands off %j without a write", async (rules, restriction) => {
    mocks.assignment.mockResolvedValue({ data: { ...assignment, ...rules } });
    mocks.record.mockResolvedValue({ data: receipt });
    expect((await review()).restriction).toBe(restriction);
    expect((await POST(request({ type: "online_text_entry", content: "Essay" }), context)).status).toBe(409);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("requires a verified student, attempt and eligibility before a hand-in", async () => {
    mocks.record.mockResolvedValue({ data: {} });
    expect((await review()).restriction).toBe("unavailable");
    mocks.record.mockResolvedValue({ data: original });
    mocks.assignment.mockResolvedValue({ data: { ...assignment, can_submit: undefined } });
    expect((await review()).restriction).toBe("unavailable");
    expect((await POST(request({ type: "online_text_entry", content: "Essay" }), context)).status).toBe(409);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([{ ...receipt, assignment_id: "457" }, { ...receipt, user_id: "20" }, {}])("requires a receipt for the same assignment and student", async result => {
    mocks.fetch.mockResolvedValue(Response.json(result));
    expect((await POST(request({ type: "online_text_entry", content: "Essay" }), context)).status).toBe(502);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.sql.mock.calls.some(([query]) => query.join("").includes("UPDATE"))).toBe(false);
  });

  const fileAssignment = { ...assignment, submission_types: ["online_upload"], allowed_extensions: ["pdf"] };
  const ticket = { upload_url: "https://storage.example.edu/upload", upload_params: { key: "path", policy: "signed" } };
  it("stops if an attempt landed in Canvas while the file was uploading", async () => {
    mocks.assignment.mockResolvedValue({ data: fileAssignment });
    await review();
    mocks.fetch.mockResolvedValueOnce(Response.json(ticket)).mockImplementationOnce(async () => {
      mocks.record.mockResolvedValue({ data: receipt });
      return Response.json({ id: "71" });
    });
    expect((await POST(upload("work.pdf"), context)).status).toBe(409);
    expect(mocks.fetch.mock.calls.some(([url]) => url.endsWith("/submissions"))).toBe(false);
  });
  it("validates the full file set before sending bytes, then uses signed fields and confirms copied attachments", async () => {
    mocks.assignment.mockResolvedValue({ data: fileAssignment });
    await review();
    expect((await POST(upload("work.pdf", "other.txt"), context)).status).toBe(400);
    expect((await POST(upload("work.pdf", "WORK.pdf"), context)).status).toBe(400);
    expect(mocks.fetch).not.toHaveBeenCalled();
    const confirmation = "https://school.instructure.com/api/v1/files/71/create_success?uuid=example";
    mocks.fetch
      .mockResolvedValueOnce(Response.json(ticket))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: confirmation } }))
      .mockResolvedValueOnce(Response.json({ id: "71" }))
      .mockResolvedValueOnce(Response.json(ticket))
      .mockResolvedValueOnce(Response.json({ id: "9223372036854775807" }, { status: 201 }))
      .mockResolvedValueOnce(Response.json({
        ...receipt, submission_type: "online_upload",
        attachments: [{ id: "90", display_name: "a.pdf", size: 4 }, { id: "9223372036854775807", display_name: "b.PDF", size: 4 }],
      }));
    const result = await POST(upload("a.pdf", "b.PDF"), context);
    expect(submissionReceipt.parse(await result.json()).receipt.files.map(file => file.name)).toEqual(["a.pdf", "b.PDF"]);
    const uploads = mocks.fetch.mock.calls.filter(([url]) => url === ticket.upload_url);
    expect(uploads).toHaveLength(2);
    for (const [, init] of uploads) {
      expect(init.headers).toEqual({});
      expect([...init.body.keys()]).toEqual(["key", "policy", "file"]);
      expect(init.body.get("policy")).toBe("signed");
    }
    expect(mocks.fetch).toHaveBeenCalledWith(confirmation, expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer test-token" }) }));
    expect(mocks.fetch.mock.calls.at(-1)?.[1].body).toBe(JSON.stringify({ submission: { submission_type: "online_upload", file_ids: ["71", "9223372036854775807"] } }));
  });

  it("stops an upload if confirmation would send the token off the Canvas origin", async () => {
    mocks.assignment.mockResolvedValue({ data: fileAssignment });
    await review();
    mocks.fetch.mockResolvedValueOnce(Response.json(ticket))
      .mockResolvedValueOnce(new Response(null, { status: 303, headers: { Location: "https://other.example.edu/api/v1/files/71" } }));
    const response = await POST(upload("work.pdf"), context);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ code: "file_upload_failed" });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });
});
