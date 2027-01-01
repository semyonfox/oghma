import { cleanCourseName } from "./content-formatting";
import type { CanvasCourseSelection } from "./id";
import {
  collectCourseAssignments,
  collectCourseQuizzes,
} from "./raw-export-course-assessments";
import {
  collectCourseAnnouncements,
  collectCourseDiscussions,
  collectCoursePages,
} from "./raw-export-course-content";
import {
  collectCourseFiles,
  collectCourseModules,
  collectCourseOverview,
} from "./raw-export-course-structure";
import { collectGroupArchive } from "./raw-export-groups";
import {
  collectGenericObject,
  collectGenericPaginated,
  pathWithQuery,
  sanitizeZipPart,
  saveList,
} from "./raw-export-helpers";
import type { CourseExportContext, CourseSummary, ExportContext } from "./raw-export-types";

async function collectCoursePlanning(context: CourseExportContext) {
  const { courseId, coursePath } = context;
  const params = { context_codes: [`course_${courseId}`] };
  await saveList(
    context,
    pathWithQuery("/calendar_events", params),
    `${coursePath}/calendar/calendar-events.json`,
  );
  await saveList(
    context,
    pathWithQuery("/planner/items", params),
    `${coursePath}/planner/planner-items.json`,
  );
}

async function collectCourseGrades(context: CourseExportContext) {
  const { courseId, courseApi, coursePath } = context;
  await saveList(
    context,
    `${courseApi}/grading_standards`,
    `${coursePath}/grades/grading-standards.json`,
  );
  await saveList(
    context,
    pathWithQuery("/users/self/enrollments", {
      course_id: courseId,
      state: ["active", "invited", "completed", "inactive"],
    }),
    `${coursePath}/grades/my-enrollments.json`,
  );
}

async function collectCourseRubrics(context: CourseExportContext) {
  const { courseApi, coursePath } = context;
  const rubrics = await collectGenericPaginated(
    context,
    pathWithQuery(`${courseApi}/rubrics`, { include: ["associations", "assessments"] }),
    `${coursePath}/rubrics/rubrics.json`,
  );
  for (const rubric of rubrics) {
    if (!rubric.id) continue;
    const name = sanitizeZipPart(rubric.title, `rubric-${rubric.id}`);
    await collectGenericObject(
      context,
      pathWithQuery(`${courseApi}/rubrics/${rubric.id}`, {
        include: ["assessments", "graded_assessments", "peer_assessments"],
        style: "full",
      }),
      `${coursePath}/rubrics/${name}.json`,
    );
  }
}

async function collectCourseGroups(context: CourseExportContext) {
  const { courseApi, coursePath } = context;
  const groups = await collectGenericPaginated(
    context,
    `${courseApi}/groups`,
    `${coursePath}/groups/groups.json`,
  );
  for (const group of groups) await collectGroupArchive(context, group);
}

export async function collectCourseArchive(base: ExportContext, course: CanvasCourseSelection) {
  const courseId = String(course.id);
  const { title } = cleanCourseName(course.course_code, course.name, course.term);
  const summary: CourseSummary = { id: course.id, title, sources: {} };
  const context: CourseExportContext = {
    ...base,
    courseId,
    courseApi: `/courses/${courseId}`,
    coursePath: sanitizeZipPart(title, `course-${courseId}`),
    summary,
  };
  await collectCourseOverview(context, course);
  await collectCourseModules(context);
  await collectCourseFiles(context);
  await collectCoursePages(context);
  await collectCourseAnnouncements(context);
  await collectCourseDiscussions(context);
  await collectCourseAssignments(context);
  await collectCourseQuizzes(context);
  await collectCoursePlanning(context);
  await collectCourseGrades(context);
  await collectCourseRubrics(context);
  await collectCourseGroups(context);
  base.archive.manifest.courses.push(summary);
}
