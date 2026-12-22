import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type TestRouteHandler = (
  request: NextRequest,
  context: unknown,
) => Promise<Response>;

const canvas = vi.hoisted(() => ({
  getDiscoverableCourses: vi.fn(),
  getSelfEnrollments: vi.fn(),
  getCourse: vi.fn(),
  getModules: vi.fn(),
  getPath: vi.fn(),
  getPaginatedPath: vi.fn(),
  getPlannerItems: vi.fn(),
}));

vi.mock("@/lib/api-error", () => ({
  requireAuth: vi.fn(),
  withErrorHandler:
    (handler: TestRouteHandler) =>
    async (request: NextRequest, context?: unknown) => {
      try {
        return await handler(request, context);
      } catch (error) {
        const apiError = error as { statusCode?: number; userMessage?: string };
        return new Response(JSON.stringify({ error: apiError.userMessage }), {
          status: apiError.statusCode ?? 500,
        });
      }
    },
  ApiError: class extends Error {
    constructor(
      public statusCode: number,
      public userMessage: string,
    ) {
      super(userMessage);
    }
  },
}));
vi.mock("@/lib/canvas/credentials", () => ({
  loadCanvasCredentials: vi.fn(),
}));
vi.mock("@/lib/canvas/client", () => ({
  CanvasClient: vi.fn(function CanvasClient() {
    return canvas;
  }),
}));
vi.mock("@/database/pgsql", () => ({ default: vi.fn() }));

import { requireAuth } from "@/lib/api-error";
import { loadCanvasCredentials } from "@/lib/canvas/credentials";
import sql from "@/database/pgsql";
import { GET } from "@/app/api/canvas/courses/route";
import { GET as coursework } from "@/app/api/canvas/coursework/route";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireAuth).mockResolvedValue({
    user_id: "user-123",
    email: "student@example.com",
    session_version: 1,
  });
  vi.mocked(loadCanvasCredentials).mockResolvedValue({
    domain: "example.instructure.com",
    token: "token",
  });
});

describe("GET /api/canvas/courses", () => {
  it("returns 502 rather than retrying serialization for an invalid upstream ID", async () => {
    canvas.getDiscoverableCourses.mockResolvedValue({
      data: [{ id: "9223372036854775808", name: "Invalid" }],
    });

    const response = await GET(
      new NextRequest("http://localhost/api/canvas/courses"),
    );
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: "Canvas returned an invalid course ID",
    });
  });

  it("includes an importable course Canvas hides from its regular course list", async () => {
    canvas.getDiscoverableCourses.mockResolvedValue({
      data: [{ id: "42", name: "Current" }],
    });
    canvas.getSelfEnrollments.mockResolvedValue({
      data: [
        {
          course_id: "9007199254740993",
          workflow_state: "completed",
        },
      ],
    });
    vi.mocked(sql).mockResolvedValue([] as never);
    canvas.getCourse.mockResolvedValue({
      data: {
        id: "9007199254740993",
        name: "Historical",
        course_code: "CT101",
      },
    });

    const response = await GET(
      new NextRequest("http://localhost/api/canvas/courses"),
    );

    expect(response.status).toBe(200);
    expect(canvas.getSelfEnrollments).toHaveBeenCalledOnce();
    expect(canvas.getCourse).toHaveBeenCalledWith("9007199254740993");
    expect((await response.json()).courses).toMatchObject([
      { id: "42", name: "Current" },
      {
        id: "9007199254740993",
        name: "Historical",
        course_code: "CT101",
        historical: true,
        canvasStatus: "past",
      },
    ]);
  });
});

describe("GET /api/canvas/coursework", () => {
  const endpoint = "http://localhost/api/canvas/coursework";
  const course = {
    id: "9007199254740993",
    name: "Operating systems",
    enrollments: [{ type: "student", computed_current_score: 72 }],
  };
  const selected = `${endpoint}?courseId=${course.id}&domain=example.instructure.com`;

  it.each(["active", "completed"])("lists %s student courses on sites that reject enrollment_type", async (state) => {
    const teaching = { id: "51", name: "Tutorials", enrollments: [{ type: "teacher" }] };
    const mixed = {
      ...course,
      enrollments: [...teaching.enrollments, { type: "StudentEnrollment", computed_current_score: 72 }],
    };
    canvas.getPaginatedPath.mockImplementation(async (path: string) => {
      const { pathname, searchParams } = new URL(path, endpoint);
      if (pathname !== "/courses") return { data: [] };
      if (searchParams.has("enrollment_type")) return { data: [], error: "Bad Request" };
      return { data: searchParams.get("enrollment_state") === state ? [teaching, mixed] : [] };
    });
    canvas.getPlannerItems.mockResolvedValue({
      data: [
        { course_id: teaching.id, plannable_type: "assignment", plannable_id: "5", plannable: { title: "Mark" } },
      ],
    });
    const response = await coursework(new NextRequest(`${endpoint}?enrolment=${state}`));
    expect(await response.json()).toMatchObject({
      courses: [{ id: course.id, score: 72 }],
      items: [],
      incomplete: [],
    });
  });

  it("keeps the available marks when a finished course has no enrolment details", async () => {
    canvas.getPaginatedPath.mockResolvedValue({
      data: [course, { id: "87", name: "Restricted course" }],
    });
    const response = await coursework(new NextRequest(`${endpoint}?enrolment=completed`));
    expect(await response.json()).toMatchObject({
      courses: [{ id: course.id, score: 72 }],
      incomplete: ["courses"],
    });
  });

  it("keeps the planner useful when the missing work feed is unavailable", async () => {
    canvas.getPaginatedPath.mockImplementation(async (path: string) =>
      path.startsWith("/courses?") ? { data: [course] } : { data: [], forbidden: true },
    );
    canvas.getPlannerItems.mockResolvedValue({
      data: [{
        course_id: course.id,
        plannable_type: "quiz",
        plannable_id: "4",
        plannable: { title: "Scheduling", assignment_id: "14" },
        submissions: { feedback: { comment: "Check the queue" } },
      }],
    });

    const response = await coursework(new NextRequest(endpoint));
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toMatchObject({
      courses: [{ id: course.id, score: 72 }],
      items: [{ id: "14", submission: { feedback: { comment: "Check the queue" } } }],
      incomplete: ["missing"],
    });
  });

  it("only requests the caller's feedback and withholds unpublished work and unposted marks", async () => {
    canvas.getPath.mockResolvedValue({ data: { ...course, hide_final_grades: true } });
    const assignments = [
      { id: 11, name: "Lab", submission: { score: 18, grade: "A", posted_at: null } },
      { id: 12, name: "Draft", published: false },
    ];
    const records = assignments.map(({ id }) => ({
      assignment_id: id,
      user_id: 3,
      submission_comments: [
        { author_id: "3", comment: "My question" },
        { author_id: "4", comment: "Tutor response" },
      ],
      rubric_assessment: { tests: { points: 18 } },
      posted_at: null,
    }));
    canvas.getPaginatedPath.mockImplementation(async (path: string) =>
      path.includes("/assignment_groups")
        ? { data: [{ id: 5, name: "Labs", assignments }] }
        : { data: records },
    );

    const response = await coursework(new NextRequest(selected));
    const body = await response.json();
    expect(canvas.getPaginatedPath).toHaveBeenCalledWith(
      expect.stringMatching(/\/students\/submissions\?(?!.*student_ids).*submission_comments/),
    );
    expect(body.course).toMatchObject({ hidden: true, score: null });
    expect(body.groups[0].assignments).toMatchObject([
      { id: "11", submission: { grade: null, score: null } },
    ]);
    expect(Object.keys(body.feedback)).toEqual(["11"]);
    expect(body.feedback["11"]).toMatchObject({
      comments: [{ comment: "Tutor response" }],
      rubric: null,
    });
  });

  it("stops a stale selection before looking up a course on a different instance", async () => {
    const url = selected.replace("example.instructure.com", "other.instructure.com");
    expect((await coursework(new NextRequest(url))).status).toBe(409);
    expect(canvas.getPath).not.toHaveBeenCalled();
    expect(canvas.getPaginatedPath).not.toHaveBeenCalled();
    vi.mocked(loadCanvasCredentials).mockResolvedValue(null);
    expect((await coursework(new NextRequest(endpoint))).status).toBe(412);
  });
});
