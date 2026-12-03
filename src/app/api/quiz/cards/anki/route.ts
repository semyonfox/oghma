import { NextResponse } from "next/server";
import { ApiError, requireAuth, requireValidId, tracedError, withErrorHandler } from "@/lib/api-error";
import { config } from "@/lib/config";
import { BodyTooLargeError, readBoundedBody } from "@/lib/http/bounded-body";
import { AnkiPackageError } from "@/lib/quiz/anki-archive";
import { loadAnkiExport, saveAnkiImport } from "@/lib/quiz/anki-cards";
import { exportAnkiPackage, importAnkiPackage } from "@/lib/quiz/anki";
import { checkRateLimit } from "@/lib/rate-limiter";

export const runtime = "nodejs";

export const GET = withErrorHandler(async (request) => {
  const user = await requireAuth();
  const limited = await checkRateLimit("quiz-anki", user.user_id);
  if (limited) return limited;

  const { searchParams } = request.nextUrl;
  const noteId = searchParams.get("noteId");
  const course = searchParams.get("courseId");
  let scope: { noteId: string } | { courseId: number };
  if (noteId !== null && course === null) {
    scope = { noteId: requireValidId(noteId, "note ID") };
  } else if (noteId === null && course && /^\d{1,10}$/.test(course) && Number(course) <= 2_147_483_647) {
    scope = { courseId: Number(course) };
  } else {
    throw new ApiError(400, "Provide one note or course to export");
  }

  try {
    const { name, cards } = await loadAnkiExport(user.user_id, scope);
    const archive = await exportAnkiPackage(name, cards);
    const filename = name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "").slice(0, 100);
    return new NextResponse(Buffer.from(archive), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${filename || "oghmanotes"}.apkg"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof AnkiPackageError) return tracedError(error.message, 413);
    throw error;
  }
});

export const POST = withErrorHandler(async (request) => {
  const user = await requireAuth();
  const limited = await checkRateLimit("quiz-anki", user.user_id);
  if (limited) return limited;
  const noteId = requireValidId(request.nextUrl.searchParams.get("noteId"), "note ID");

  try {
    const bytes = await readBoundedBody(request, Math.min(config.upload.maxFileSizeBytes, 50 * 1024 ** 2));
    const { cards, skipped, duplicates } = await importAnkiPackage(bytes);
    const saved = await saveAnkiImport(user.user_id, noteId, cards);
    return NextResponse.json({ added: saved.added, duplicates: saved.duplicates + duplicates, skipped });
  } catch (error) {
    if (error instanceof BodyTooLargeError) return tracedError("Anki package exceeds the upload limit", 413);
    if (error instanceof AnkiPackageError) {
      const status = { invalid: 400, too_large: 413, unsupported: 422 }[error.reason];
      return tracedError(error.message, status);
    }
    throw error;
  }
});
