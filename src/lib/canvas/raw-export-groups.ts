import type { CanvasRecord } from "./client";
import {
  addJsonEntry,
  collectContextFiles,
  collectGenericObject,
  collectGenericPaginated,
  collectMedia,
  sanitizeZipPart,
} from "./raw-export-helpers";
import type { ExportContext } from "./raw-export-types";

async function collectGroupDiscussions(context: ExportContext, apiBase: string, groupPath: string) {
  const path = `${groupPath}/discussions`;
  const topics = await collectGenericPaginated(
    context,
    `${apiBase}/discussion_topics`,
    `${path}/discussions.json`,
  );
  for (const topic of topics) {
    if (!topic.id) continue;
    const topicApi = `${apiBase}/discussion_topics/${topic.id}`;
    const name = sanitizeZipPart(topic.title, `discussion-${topic.id}`);
    await collectGenericObject(context, topicApi, `${path}/${name}.json`);
    await collectGenericObject(context, `${topicApi}/view`, `${path}/${name}-view.json`);
    await collectGenericPaginated(context, `${topicApi}/entries`, `${path}/${name}-entries.json`);
  }
}

export async function collectGroupArchive(context: ExportContext, group: CanvasRecord) {
  const { state } = context;
  const groupId = group.id;
  if (!groupId || state.seenGroupIds.has(String(groupId))) return;
  state.seenGroupIds.add(String(groupId));
  const path = `_groups/${sanitizeZipPart(group.name, `group-${groupId}`)}`;
  const api = `/groups/${groupId}`;
  addJsonEntry(context, `${path}/group.json`, group);
  await collectContextFiles(context, api, `${path}/files`);
  await collectGroupDiscussions(context, api, path);
  await collectGenericPaginated(context, `${api}/collaborations`, `${path}/collaborations.json`);
  await collectGenericObject(context, `${api}/conferences`, `${path}/conferences.json`);
  await collectGenericPaginated(context, `${api}/content_exports`, `${path}/content-exports.json`);
  await collectMedia(context, api, path);
}
