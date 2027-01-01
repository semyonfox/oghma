import type { CanvasRecord } from "./client";
import {
  addMarkdownEntry,
  collectDownloadableAttachments,
  collectFile,
  collectGenericObject,
  collectGenericPaginated,
  entryName,
  pathWithQuery,
  recordArray,
  sanitizeZipPart,
  saveList,
  saveListIfAny,
  saveRecord,
} from "./raw-export-helpers";
import type { CourseExportContext } from "./raw-export-types";

const ASSIGNMENT_INCLUDES = ["submission", "rubric"];
const SUBMISSION_INCLUDES = [
  "submission_comments",
  "rubric_assessment",
  "submission_history",
  "attachments",
  "assignment",
];

function collectAttachments(context: CourseExportContext, record: CanvasRecord, path: string) {
  for (const attachment of recordArray(record.attachments)) {
    collectFile(context, attachment, `${path}/${entryName(attachment)}`);
  }
}

async function collectAssignment(
  context: CourseExportContext,
  { id, name: assignmentName }: CanvasRecord,
) {
  const name = sanitizeZipPart(assignmentName, `assignment-${id}`);
  const path = `${context.coursePath}/assignments/${name}`;
  const assignmentApi = `${context.courseApi}/assignments/${id}`;
  const assignment = await saveRecord(
    context,
    pathWithQuery(assignmentApi, { include: ASSIGNMENT_INCLUDES }),
    `${path}/assignment.json`,
  );
  if (assignment) {
    addMarkdownEntry(context, `${path}/assignment.md`, assignment, {
      title: assignment.name ?? name,
      html: assignment.description,
      metadata: { due_at: assignment.due_at, points_possible: assignment.points_possible },
    });
    collectAttachments(context, assignment, `${path}/attachments`);
    collectDownloadableAttachments(context, assignment, path);
  }
  const submission = await saveRecord(
    context,
    pathWithQuery(`${assignmentApi}/submissions/self`, { include: SUBMISSION_INCLUDES }),
    `${path}/my-submission.json`,
  );
  if (submission) {
    const attachmentsPath = `${path}/my-submission-attachments`;
    collectAttachments(context, submission, attachmentsPath);
    for (const history of recordArray(submission.submission_history)) {
      collectAttachments(
        context,
        history,
        `${attachmentsPath}/history-${history.attempt ?? "unknown"}`,
      );
    }
    collectDownloadableAttachments(context, submission, `${path}/my-submission`);
  }
  await collectGenericPaginated(
    context,
    pathWithQuery(`${assignmentApi}/peer_reviews`, { include: ["submission_comments", "user"] }),
    `${path}/peer-reviews.json`,
  );
}

export async function collectCourseAssignments(context: CourseExportContext) {
  const { courseId, courseApi, coursePath, summary } = context;
  await saveList(
    context,
    pathWithQuery(`${courseApi}/assignment_groups`, { include: ["assignments", "submission"] }),
    `${coursePath}/assignments/assignment-groups.json`,
  );
  const assignments = await saveList(
    context,
    pathWithQuery(`${courseApi}/assignments`, { include: ASSIGNMENT_INCLUDES }),
    `${coursePath}/assignments/assignments.json`,
  );
  summary.sources.assignments = assignments.length;
  await saveList(
    context,
    pathWithQuery(`${courseApi}/students/submissions`, {
      student_ids: ["self"],
      include: SUBMISSION_INCLUDES,
    }),
    `${coursePath}/submissions/my-submissions.json`,
  );
  for (const assignment of assignments) await collectAssignment(context, assignment);
  await collectGenericObject(
    context,
    pathWithQuery("/users/self/missing_submissions", {
      course_ids: [courseId],
      include: ["planner_overrides", "course"],
    }),
    `${coursePath}/assignments/missing-submissions.json`,
  );
}

async function collectQuiz(context: CourseExportContext, { id, title }: CanvasRecord) {
  const name = sanitizeZipPart(title, `quiz-${id}`);
  const path = `${context.coursePath}/quizzes/${name}`;
  const quizApi = `${context.courseApi}/quizzes/${id}`;
  const quiz = await saveRecord(context, quizApi, `${path}/quiz.json`);
  if (quiz) {
    addMarkdownEntry(context, `${path}/quiz.md`, quiz, {
      title: quiz.title ?? name,
      html: quiz.description,
      metadata: { due_at: quiz.due_at, points_possible: quiz.points_possible },
    });
  }
  await saveListIfAny(context, `${quizApi}/submissions`, `${path}/submissions.json`);
  await collectGenericObject(context, `${quizApi}/submissions/self`, `${path}/my-submission.json`);
  await collectGenericPaginated(context, `${quizApi}/questions`, `${path}/questions.json`);
}

export async function collectCourseQuizzes(context: CourseExportContext) {
  const { courseApi, coursePath, summary } = context;
  const quizzes = await saveList(
    context,
    `${courseApi}/quizzes`,
    `${coursePath}/quizzes/quizzes.json`,
  );
  summary.sources.quizzes = quizzes.length;
  for (const quiz of quizzes) await collectQuiz(context, quiz);
}
