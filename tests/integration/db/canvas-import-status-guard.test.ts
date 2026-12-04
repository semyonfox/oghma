import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { requireE2EDatabaseUrl } from "../helpers/env";

const sql = postgres(requireE2EDatabaseUrl(), { max: 1 });

afterAll(async () => {
  await sql.end();
});

async function importRow(status: string) {
  const userId = randomUUID();
  const jobId = randomUUID();
  const importId = randomUUID();
  await sql`
    INSERT INTO app.login (user_id, email, hashed_password, canvas_token, canvas_domain)
    VALUES (
      ${userId}::uuid,
      ${`${userId}@example.test`},
      'not-a-password',
      'disposable-token',
      'canvas.example.test'
    )
  `;
  await sql`
    INSERT INTO app.canvas_import_jobs (id, user_id, status, course_ids)
    VALUES (${jobId}::uuid, ${userId}::uuid, 'processing', '["42"]')
  `;
  await sql`
    INSERT INTO app.canvas_imports (
      id, job_id, user_id, status, canvas_course_id, canvas_file_id,
      canvas_module_id, filename, mime_type
    ) VALUES (
      ${importId}::uuid, ${jobId}::uuid, ${userId}::uuid, ${status}, 42, 42, -1,
      'Lecture.pdf', 'application/pdf'
    )
  `;
  return { userId, importId };
}

async function removeFixture(userId: string) {
  await sql`DELETE FROM app.canvas_imports WHERE user_id = ${userId}::uuid`;
  await sql`DELETE FROM app.canvas_import_jobs WHERE user_id = ${userId}::uuid`;
  await sql`DELETE FROM app.login WHERE user_id = ${userId}::uuid`;
}

describe("canvas import status guard", () => {
  it("rejects moving a finished file back to pending", async () => {
    const fixture = await importRow("complete");
    try {
      await sql`
        UPDATE app.canvas_imports
        SET filename = 'Renamed.pdf'
        WHERE id = ${fixture.importId}::uuid
      `;
      await expect(sql`
        UPDATE app.canvas_imports
        SET status = 'pending', updated_at = NOW()
        WHERE id = ${fixture.importId}::uuid
      `).rejects.toThrow(/illegal canvas import transition complete -> pending/);

      const [row] = await sql<{ status: string; filename: string }[]>`
        SELECT status, filename FROM app.canvas_imports WHERE id = ${fixture.importId}::uuid
      `;
      expect(row).toMatchObject({ status: "complete", filename: "Renamed.pdf" });
    } finally {
      await removeFixture(fixture.userId);
    }
  });

  it("rejects a status string an in-flight row used to accept", async () => {
    const fixture = await importRow("pending");
    try {
      await expect(sql`
        UPDATE app.canvas_imports
        SET status = 'done', updated_at = NOW()
        WHERE id = ${fixture.importId}::uuid
      `).rejects.toThrow(/canvas_imports_status_check/);

      const [row] = await sql<{ status: string }[]>`
        SELECT status FROM app.canvas_imports WHERE id = ${fixture.importId}::uuid
      `;
      expect(row.status).toBe("pending");
    } finally {
      await removeFixture(fixture.userId);
    }
  });

  it("still lets a failed file start again", async () => {
    const fixture = await importRow("error");
    try {
      await sql`
        UPDATE app.canvas_imports
        SET status = 'pending', error_message = NULL, updated_at = NOW()
        WHERE id = ${fixture.importId}::uuid
      `;
      const [row] = await sql<{ status: string }[]>`
        SELECT status FROM app.canvas_imports WHERE id = ${fixture.importId}::uuid
      `;
      expect(row.status).toBe("pending");
    } finally {
      await removeFixture(fixture.userId);
    }
  });
});
