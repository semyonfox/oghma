import sql from "@/database/pgsql";
import type { LoadedAssignment } from "./load-assignment";
import type { PledgeRecord } from "./submission";

interface PledgeRow extends Omit<PledgeRecord, "acceptedAt"> {
  accepted_at: Date;
}

function toRecord({ accepted_at, ...row }: PledgeRow): PledgeRecord {
  return { ...row, acceptedAt: accepted_at.toISOString() };
}

export async function savePledge(loaded: LoadedAssignment, assignmentName: string, pledge: string) {
  const { userId, domain, courseId, assignmentId } = loaded;
  const [row] = await sql<PledgeRow[]>`
    INSERT INTO app.pledge_acceptances
      (user_id, canvas_domain, canvas_course_id, canvas_assignment_id, assignment_name, pledge)
    VALUES (${userId}::uuid, ${domain}, ${courseId}::bigint, ${assignmentId}::bigint, ${assignmentName}, ${pledge})
    RETURNING id, pledge, accepted_at, outcome, canvas_attempt AS attempt
  `;
  return toRecord(row);
}

export async function markPledgeSent(id: string, userId: string, attempt: number, submissionId: string) {
  await sql`
    UPDATE app.pledge_acceptances
    SET outcome = 'sent', canvas_attempt = ${attempt}, canvas_submission_id = ${submissionId}::bigint
    WHERE id = ${id}::uuid AND user_id = ${userId}::uuid
  `;
}

export async function markPledgeRefused(id: string, userId: string) {
  await sql`
    UPDATE app.pledge_acceptances SET outcome = 'refused' WHERE id = ${id}::uuid AND user_id = ${userId}::uuid
  `;
}

export async function listPledges({ userId, domain, courseId, assignmentId }: LoadedAssignment) {
  const rows = await sql<PledgeRow[]>`
    SELECT id, pledge, accepted_at, outcome, canvas_attempt AS attempt
    FROM app.pledge_acceptances
    WHERE user_id = ${userId}::uuid AND canvas_domain = ${domain}
      AND canvas_course_id = ${courseId}::bigint AND canvas_assignment_id = ${assignmentId}::bigint
    ORDER BY accepted_at DESC
  `;
  return rows.map(toRecord);
}

const outcomes = {
  sent: "Sent to Canvas",
  refused: "Refused by Canvas",
  unclear: "Sent, but Canvas did not confirm it",
};

export async function pledgeExport(userId: string) {
  const rows = await sql<(PledgeRow & {
    assignment_name: string;
    canvas_domain: string;
    canvas_course_id: string;
    canvas_assignment_id: string;
    canvas_submission_id: string | null;
  })[]>`
    SELECT id, pledge, accepted_at, outcome, canvas_attempt AS attempt, assignment_name, canvas_domain,
      canvas_course_id::text, canvas_assignment_id::text, canvas_submission_id::text
    FROM app.pledge_acceptances WHERE user_id = ${userId}::uuid ORDER BY accepted_at
  `;
  if (!rows.length) return null;
  const records = rows.map((row) => [
    `## ${row.assignment_name}`,
    `- Accepted: ${row.accepted_at.toISOString()}`,
    `- Result: ${outcomes[row.outcome]}`,
    `- Assignment: https://${row.canvas_domain}/courses/${row.canvas_course_id}/assignments/${row.canvas_assignment_id}`,
    ...(row.attempt ? [`- Attempt: ${row.attempt}`, `- Canvas submission ID: ${row.canvas_submission_id}`] : []),
    "",
    row.pledge,
  ].join("\n"));
  return `# Academic integrity pledges\n\nSaved by OghmaNotes. Canvas does not get a separate tick.\n\n${records.join("\n\n")}\n`;
}
