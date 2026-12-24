import { CanvasClient } from "@/lib/canvas/client";
import { syncAssignmentMetadata } from "@/lib/canvas/sync-assignments";
import { cleanCourseName } from "@/lib/canvas/content-formatting";
import { loadCanvasCredentials } from "@/lib/canvas/credentials";
import {
  discoverCanvasCourses,
  isCanvasCourseImportable,
} from "@/lib/canvas/sync-courses";
import { recordCanvasCourseStatuses } from "@/lib/canvas/course-status";
import sql from "@/database/pgsql";

export async function syncAssignments(userId: string) {
  const credentials = await loadCanvasCredentials(userId);
  if (!credentials) {
    return {
      synced: false,
      code: "not_connected",
      reason: "No Canvas account connected",
    };
  }

  const client = new CanvasClient(credentials.domain, credentials.token);

  const discovery = await discoverCanvasCourses(client);
  if (discovery.error) {
    return {
      synced: false,
      code: discovery.unauthorized ? "reconnect" : "unavailable",
      reason: discovery.error,
    };
  }
  await recordCanvasCourseStatuses(userId, discovery.data);
  const importable = discovery.data.filter(isCanvasCourseImportable);
  const active = await sql<{ id: string }[]>`
    SELECT id::text AS id FROM unnest(${importable.map((course) => String(course.id))}::bigint[]) AS id
    WHERE NOT app.course_archived(${userId}::uuid, id)
  `;
  const activeIds = new Set(active.map((row) => row.id));
  const courses = importable.filter((course) => activeIds.has(String(course.id)));

  let totalSynced = 0;
  let totalErrors = 0;
  let totalRemoved = 0;

  for (const course of courses) {
    const { title: courseTitle } = cleanCourseName(
      course.course_code,
      course.name,
      course.term,
    );
    const { synced, errors, removed } = await syncAssignmentMetadata(
      String(course.id),
      userId,
      courseTitle,
      client,
    );
    totalSynced += synced;
    totalErrors += errors;
    totalRemoved += removed;
  }

  return {
    synced: true,
    count: totalSynced,
    errors: totalErrors,
    removed: totalRemoved,
  };
}
