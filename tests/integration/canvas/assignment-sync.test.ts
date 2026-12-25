import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import sql from "@/database/pgsql";
import { syncAssignmentMetadata } from "@/lib/canvas/sync-assignments";
import type { CanvasAssignment } from "@/lib/canvas/client";

const users: string[] = [];

async function user() {
  const id = randomUUID();
  users.push(id);
  await sql`INSERT INTO app.login (user_id, email, hashed_password)
    VALUES (${id}::uuid, ${`${id}@example.test`}, 'not-a-password')`;
  return id;
}

function client(assignments: CanvasAssignment[], domain = "school.instructure.com") {
  return {
    baseUrl: `https://${domain}/api/v1`,
    getAssignments: async () => ({ data: assignments, forbidden: false }),
  };
}

async function statusOf(userId: string, canvasAssignmentId: string) {
  const [row] = await sql<{ status: string }[]>`
    SELECT status FROM app.assignments
    WHERE user_id = ${userId}::uuid AND canvas_assignment_id = ${canvasAssignmentId}::bigint
  `;
  return row?.status ?? null;
}

describe("Canvas assignment sync with PostgreSQL", () => {
  beforeEach(() => {
    if (!process.env.DATABASE_URL?.includes("e2e")) throw new Error("Disposable e2e database required");
  });

  afterAll(async () => {
    await sql`DELETE FROM app.assignments WHERE user_id = ANY(${users}::uuid[])`;
    await sql`DELETE FROM app.login WHERE user_id = ANY(${users}::uuid[])`;
    await sql.end();
  });

  it("keeps tracker progress the user set and upserts without duplicates", async () => {
    const userId = await user();
    const overdue = { id: "9007199254740993", name: "Lab", due_at: "2020-01-01T00:00:00Z" };
    await syncAssignmentMetadata("42", userId, "Course", client([overdue]));
    expect(await statusOf(userId, overdue.id)).toBe("late");

    await sql`UPDATE app.assignments SET status = 'done'
      WHERE user_id = ${userId}::uuid AND canvas_assignment_id = ${overdue.id}::bigint`;
    await syncAssignmentMetadata("42", userId, "Course", client([overdue]));
    expect(await statusOf(userId, overdue.id)).toBe("done");

    const [{ count }] = await sql<{ count: number }[]>`
      SELECT COUNT(*)::int AS count FROM app.assignments WHERE user_id = ${userId}::uuid
    `;
    expect(count).toBe(1);
  });

  it("keeps the due date the student last saw until Canvas moves it back", async () => {
    const userId = await user();
    const sync = async (due_at: string) => {
      await syncAssignmentMetadata("42", userId, "Course", client([{ id: "1", name: "Lab", due_at }]));
      const [row] = await sql<{ previous_due_at: Date | null }[]>`
        SELECT previous_due_at FROM app.assignments WHERE user_id = ${userId}::uuid
      `;
      return row.previous_due_at?.toISOString() ?? null;
    };

    expect(await sync("2030-03-06T23:59:00Z")).toBeNull();
    expect(await sync("2030-03-06T23:59:59Z")).toBeNull();
    expect(await sync("2030-03-09T17:00:00Z")).toBe("2030-03-06T23:59:59.000Z");
    expect(await sync("2030-03-10T17:00:00Z")).toBe("2030-03-06T23:59:59.000Z");
    expect(await sync("2030-03-06T23:59:00Z")).toBeNull();
  });

  it("removes assignments deleted in Canvas but keeps other courses and manual tasks", async () => {
    const userId = await user();
    const kept = { id: "1", name: "Kept", due_at: "2030-01-01T00:00:00Z" };
    const deleted = { id: "2", name: "Deleted", due_at: "2030-01-01T00:00:00Z" };
    const otherCourse = { id: "3", name: "Other course", due_at: "2030-01-01T00:00:00Z" };
    await syncAssignmentMetadata("42", userId, "Course", client([kept, deleted]));
    await syncAssignmentMetadata("43", userId, "Other", client([otherCourse]));
    await sql`INSERT INTO app.assignments (user_id, title, source, assignment_type)
      VALUES (${userId}::uuid, 'Manual', 'manual', 'manual')`;

    const result = await syncAssignmentMetadata("42", userId, "Course", client([kept]));

    expect(result.removed).toBe(1);
    const rows = await sql<{ title: string }[]>`
      SELECT title FROM app.assignments WHERE user_id = ${userId}::uuid ORDER BY title
    `;
    expect(rows.map((row) => row.title)).toEqual(["Kept", "Manual", "Other course"]);
  });

  it("isolates upserts, pruning and feedback when Canvas instances share IDs", async () => {
    const userId = await user();
    const assignment = { id: "1", name: "First school", due_at: "2030-01-01T00:00:00Z" };
    const first = client([assignment, { ...assignment, id: "2", name: "First school only" }]);
    const second = {
      ...client([{ ...assignment, name: "Second school" }], "other-school.instructure.com"),
      getRecentAssignmentFeedback: async () => ({
        data: [{ assignment_id: "1", submission_comments: [{ comment: "Second school feedback" }] }],
      }),
    };
    await syncAssignmentMetadata("42", userId, "Course", first);
    const result = await syncAssignmentMetadata("42", userId, "Course", second);

    expect(result).toEqual({ synced: 1, removed: 0, errors: 0 });
    const rows = await sql`
      SELECT a.title, a.canvas_domain, f.comments->0->>'comment' AS feedback
      FROM app.assignments a
      LEFT JOIN app.assignment_feedback f ON f.assignment_id = a.id
      WHERE a.user_id = ${userId}::uuid ORDER BY a.title
    `;
    expect(rows).toEqual([
      { title: "First school", canvas_domain: "school.instructure.com", feedback: null },
      { title: "First school only", canvas_domain: "school.instructure.com", feedback: null },
      { title: "Second school", canvas_domain: "other-school.instructure.com", feedback: "Second school feedback" },
    ]);
  });

  it("adopts listed legacy rows with no instance instead of duplicating them", async () => {
    const userId = await user();
    await sql`INSERT INTO app.assignments (user_id, canvas_course_id, canvas_assignment_id, title, status, source)
      VALUES (${userId}::uuid, 42, 1, 'Legacy', 'in_progress', 'canvas'),
             (${userId}::uuid, 42, 9, 'Unlisted legacy', 'todo', 'canvas')`;
    await syncAssignmentMetadata("42", userId, "Course", client([
      { id: "1", name: "Listed", due_at: "2030-01-01T00:00:00Z" },
    ]));

    const rows = await sql`
      SELECT canvas_assignment_id::text AS id, canvas_domain, status FROM app.assignments
      WHERE user_id = ${userId}::uuid ORDER BY canvas_assignment_id
    `;
    expect(rows).toEqual([
      { id: "1", canvas_domain: "school.instructure.com", status: "in_progress" },
      { id: "9", canvas_domain: null, status: "todo" },
    ]);
  });
});
