import type { CanvasCourseSelection } from "./id";
import {
  addJsonEntry,
  collectContextFiles,
  collectDownloadableAttachments,
  collectFile,
  collectGenericObject,
  collectGenericPaginated,
  collectMedia,
  entryName,
  getJson,
  pathWithQuery,
  sanitizeZipPart,
  saveList,
  saveObject,
} from "./raw-export-helpers";
import { isRecord } from "@/lib/utils/is-record";
import type { CourseExportContext } from "./raw-export-types";

export async function collectCourseOverview(
  context: CourseExportContext,
  course: CanvasCourseSelection,
) {
  const { client, courseApi, coursePath, state } = context;
  const detail = await getJson(
    client,
    pathWithQuery(courseApi, { include: ["term", "teachers"] }),
    `${coursePath}/course.json`,
    state.skipped,
  );
  addJsonEntry(context, `${coursePath}/course.json`, {
    selected_course: course,
    canvas_course: detail,
  });
  collectDownloadableAttachments(context, detail, `${coursePath}/course`);
  await collectCourseServices(context);
  await collectCourseOutcomes(context);
}

async function collectCourseServices(context: CourseExportContext) {
  const { courseApi: api, coursePath: path } = context;
  await collectGenericPaginated(context, `${api}/tabs`, `${path}/tabs.json`);
  await collectGenericObject(context, `${api}/users/self/progress`, `${path}/progress.json`);
  await collectGenericPaginated(context, `${api}/external_tools`, `${path}/external-tools.json`);
  await collectGenericPaginated(context, `${api}/content_exports`, `${path}/content-exports.json`);
  await collectGenericObject(context, `${api}/conferences`, `${path}/conferences.json`);
  await collectGenericPaginated(context, `${api}/collaborations`, `${path}/collaborations.json`);
  await collectMedia(context, api, path);
}

async function collectCourseOutcomes(context: CourseExportContext) {
  const { courseApi, coursePath } = context;
  await collectGenericPaginated(
    context,
    `${courseApi}/outcome_groups`,
    `${coursePath}/outcomes/outcome-groups.json`,
  );
  await collectGenericPaginated(
    context,
    pathWithQuery(`${courseApi}/outcome_results`, { user_ids: ["self"] }),
    `${coursePath}/outcomes/my-outcome-results.json`,
  );
  await saveList(context, `${courseApi}/sections`, `${coursePath}/sections.json`);
}

async function collectModuleItems(
  context: CourseExportContext,
  moduleApi: string,
  modulePath: string,
) {
  const { client, courseApi, state } = context;
  const items = await saveList(
    context,
    pathWithQuery(`${moduleApi}/items`, { include: ["content_details"] }),
    `${modulePath}/items.json`,
  );
  for (const item of items) {
    if (item.id) {
      const name = sanitizeZipPart(item.title ?? item.id, `item-${item.id}`);
      await collectGenericObject(
        context,
        `${moduleApi}/items/${item.id}`,
        `${modulePath}/items/${name}.json`,
      );
    }
    if (item.type === "File" && item.content_id) {
      const path = `${modulePath}/files`;
      const file = await getJson(client, `${courseApi}/files/${item.content_id}`, path, state.skipped);
      if (isRecord(file)) collectFile(context, file, `${path}/${entryName(file)}`);
    }
  }
}

export async function collectCourseModules(context: CourseExportContext) {
  const { courseApi, coursePath, summary } = context;
  const include = ["items", "content_details"];
  const modules = await saveList(
    context,
    pathWithQuery(`${courseApi}/modules`, { include }),
    `${coursePath}/modules/modules.json`,
  );
  summary.sources.modules = modules.length;
  for (const module of modules) {
    const moduleApi = `${courseApi}/modules/${module.id}`;
    const modulePath = `${coursePath}/modules/${sanitizeZipPart(module.name, `module-${module.id}`)}`;
    await saveObject(context, pathWithQuery(moduleApi, { include }), `${modulePath}/module.json`);
    await collectModuleItems(context, moduleApi, modulePath);
  }
}

export async function collectCourseFiles(context: CourseExportContext) {
  const { courseApi, coursePath, summary } = context;
  const files = await collectContextFiles(context, courseApi, `${coursePath}/files`, {
    list: "course-files",
    folder: "all-course-files",
  });
  summary.sources.files = files.length;
}
