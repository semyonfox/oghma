import { NextResponse } from "next/server";
import { withErrorHandler } from "@/lib/api-error";
import { loadCourseworkAssignment } from "@/lib/canvas/load-assignment";
import { loadMaterials } from "@/lib/canvas/load-assignment-materials";

export const GET = withErrorHandler(async (request) => {
  const { materials } = await loadMaterials(await loadCourseworkAssignment(request));
  return NextResponse.json({ materials }, { headers: { "Cache-Control": "private, no-store" } });
});
