import { NextRequest, NextResponse } from "next/server";
import { requireAuth, requireValidId, withErrorHandler } from "@/lib/api-error";
import { listNotesShowingTrash } from "@/lib/notes/storage/trash-images";

/** Live notes that lose an image if one Trash bundle (`id`) or all of Trash is deleted. */
export const GET = withErrorHandler(async (request: NextRequest) => {
  const user = await requireAuth();
  const id = request.nextUrl.searchParams.get("id");
  const rootId = id === null ? null : requireValidId(id, "Trash item ID");
  return NextResponse.json({ notes: await listNotesShowingTrash(user.user_id, rootId) });
});
