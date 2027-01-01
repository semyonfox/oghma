import type { CanvasRecord } from "./client";
import {
  addJsonEntry,
  addMarkdownEntry,
  collectDownloadableAttachments,
  collectGenericObject,
  collectGenericPaginated,
  listCanvasCoursePages,
  pathWithQuery,
  sanitizeZipPart,
  saveList,
  saveListIfAny,
  saveRecord,
} from "./raw-export-helpers";
import type { CourseExportContext } from "./raw-export-types";

async function collectPage(
  context: CourseExportContext,
  apiPath: string,
  pageId: string,
  fallbackTitle: unknown,
) {
  const path = `${context.coursePath}/pages/${pageId}`;
  const page = await saveRecord(context, `${context.courseApi}/${apiPath}`, `${path}.json`);
  if (!page) return false;
  addMarkdownEntry(context, `${path}.md`, page, {
    title: page.title ?? fallbackTitle ?? pageId,
    html: page.body,
    metadata: { url: page.url, updated_at: page.updated_at },
  });
  collectDownloadableAttachments(context, page, path);
  return true;
}

export async function collectCoursePages(context: CourseExportContext) {
  const { client, courseId, courseApi, coursePath, state, summary } = context;
  const listPath = `${coursePath}/pages/pages.json`;
  const pages = await listCanvasCoursePages(client, courseId, listPath, state.skipped);
  summary.sources.pages = pages.length;
  addJsonEntry(context, listPath, pages);
  await collectPage(context, "front_page", "front-page", "Front page");
  for (const page of pages) {
    const pageId = sanitizeZipPart(page.url ?? page.page_id ?? page.title, "page");
    const apiPath = `pages/${encodeURIComponent(String(page.url ?? ""))}`;
    if (!(await collectPage(context, apiPath, pageId, page.title))) continue;
    await saveListIfAny(
      context,
      `${courseApi}/${apiPath}/revisions`,
      `${coursePath}/pages/${pageId}-revisions.json`,
    );
  }
}

async function collectAnnouncement(context: CourseExportContext, { id, title }: CanvasRecord) {
  const name = sanitizeZipPart(title, `announcement-${id}`);
  const path = `${context.coursePath}/announcements/${name}`;
  const announcement = await saveRecord(
    context,
    `${context.courseApi}/discussion_topics/${id}`,
    `${path}.json`,
  );
  if (!announcement) return;
  addMarkdownEntry(context, `${path}.md`, announcement, {
    title: announcement.title ?? name,
    html: announcement.message,
    metadata: {
      posted_at: announcement.posted_at,
      delayed_post_at: announcement.delayed_post_at,
    },
  });
  collectDownloadableAttachments(context, announcement, path);
}

export async function collectCourseAnnouncements(context: CourseExportContext) {
  const { courseId, courseApi, coursePath, summary } = context;
  const announcements = await saveList(
    context,
    pathWithQuery(`${courseApi}/discussion_topics`, { only_announcements: true }),
    `${coursePath}/announcements/announcements.json`,
  );
  summary.sources.announcements = announcements.length;
  for (const announcement of announcements) await collectAnnouncement(context, announcement);
  await collectGenericPaginated(
    context,
    pathWithQuery("/announcements", { context_codes: [`course_${courseId}`] }),
    `${coursePath}/announcements/global-announcements-api.json`,
  );
}

const DISCUSSION_INCLUDES = ["all_dates", "sections", "sections_user_count"];

async function collectDiscussion(context: CourseExportContext, { id, title }: CanvasRecord) {
  const name = sanitizeZipPart(title, `discussion-${id}`);
  const path = `${context.coursePath}/discussions/${name}`;
  const topicApi = `${context.courseApi}/discussion_topics/${id}`;
  const discussion = await saveRecord(
    context,
    pathWithQuery(topicApi, { include: DISCUSSION_INCLUDES }),
    `${path}.json`,
  );
  if (discussion) {
    addMarkdownEntry(context, `${path}.md`, discussion, {
      title: discussion.title ?? name,
      html: discussion.message,
      metadata: { posted_at: discussion.posted_at, last_reply_at: discussion.last_reply_at },
    });
    collectDownloadableAttachments(context, discussion, path);
  }
  await collectGenericObject(context, `${topicApi}/view`, `${path}-view.json`);
  await collectGenericPaginated(context, `${topicApi}/entries`, `${path}-entries.json`);
}

export async function collectCourseDiscussions(context: CourseExportContext) {
  const { courseApi, coursePath, summary } = context;
  const topics = await saveList(
    context,
    pathWithQuery(`${courseApi}/discussion_topics`, {
      only_announcements: false,
      include: DISCUSSION_INCLUDES,
    }),
    `${coursePath}/discussions/discussions.json`,
  );
  summary.sources.discussions = topics.length;
  for (const topic of topics) await collectDiscussion(context, topic);
}
