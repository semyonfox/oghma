import {
  collectContextFiles,
  collectGenericObject,
  collectGenericPaginated,
  collectMedia,
  pathWithQuery,
  sanitizeZipPart,
} from "./raw-export-helpers";
import { collectGroupArchive } from "./raw-export-groups";
import type { ExportContext } from "./raw-export-types";

async function collectAccountOverview(context: ExportContext) {
  const objects = [
    ["/users/self/profile", "profile"],
    ["/users/self/settings", "settings"],
    ["/accounts/self/account_notifications", "account-notifications"],
    ["/users/self/upcoming_events", "upcoming-events"],
    ["/users/self/todo", "todo"],
  ] as const;
  for (const [path, name] of objects) {
    await collectGenericObject(context, path, `_account/${name}.json`);
  }
  await collectGenericPaginated(
    context,
    pathWithQuery("/users/self/activity_stream", { only_active_courses: false }),
    "_account/activity-stream.json",
  );
  await collectGenericObject(
    context,
    "/users/self/activity_stream/summary",
    "_account/activity-stream-summary.json",
  );
  await collectGenericObject(
    context,
    "/users/self/communication_channels",
    "_account/communication-channels.json",
  );
}

async function collectAccountResources(context: ExportContext) {
  await collectGenericPaginated(context, "/users/self/bookmarks", "_account/bookmarks.json");
  await collectGenericPaginated(context, "/comm_messages", "_account/communication-messages.json");
  await collectGenericObject(context, "/conferences", "_account/conferences.json");
  await collectGenericPaginated(
    context,
    "/users/self/content_exports",
    "_account/content-exports.json",
  );
  await collectMedia(context, "", "_account");
  await collectGenericPaginated(
    context,
    pathWithQuery("/calendar_events", { all_events: true }),
    "_account/calendar/calendar-events.json",
  );
  await collectGenericPaginated(context, "/planner/items", "_account/planner/planner-items.json");
  await collectGenericObject(
    context,
    "/users/self/missing_submissions",
    "_account/missing-submissions.json",
  );
}

async function collectConversations(context: ExportContext) {
  await collectGenericObject(
    context,
    "/conversations/unread_count",
    "_account/conversations/unread-count.json",
  );
  const params = { include: ["participant_avatars"] };
  const lists = [
    [pathWithQuery("/conversations", params), "inbox"],
    ...["unread", "starred", "archived", "sent"].map((scope) => [
      pathWithQuery("/conversations", { ...params, scope }),
      scope,
    ]),
  ];
  const conversations = new Map<string, Record<string, unknown>>();
  for (const [path, name] of lists) {
    const items = await collectGenericPaginated(
      context,
      path,
      `_account/conversations/${name}.json`,
    );
    for (const item of items) {
      if (item.id) conversations.set(String(item.id), item);
    }
  }
  for (const [id, summary] of conversations) {
    const title = sanitizeZipPart(
      summary.subject ?? summary.audience_context_name,
      `conversation-${id}`,
    );
    await collectGenericObject(
      context,
      pathWithQuery(`/conversations/${id}`, params),
      `_account/conversations/${title}.json`,
    );
  }
}

async function collectAccountGroups(context: ExportContext) {
  const groups = [
    ...(await collectGenericPaginated(
      context,
      "/users/self/groups",
      "_account/groups/groups.json",
    )),
    ...(await collectGenericPaginated(
      context,
      "/users/self/favorites/groups",
      "_account/groups/favorite-groups.json",
    )),
  ];
  for (const group of groups) await collectGroupArchive(context, group);
}

export async function collectAccountArchive(context: ExportContext) {
  await collectAccountOverview(context);
  await collectAccountResources(context);
  await collectContextFiles(context, "/users/self", "_account/user-files");
  await collectConversations(context);
  await collectAccountGroups(context);
}
