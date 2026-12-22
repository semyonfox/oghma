import { NextRequest, NextResponse } from "next/server";
import { Readable } from "stream";
import sql from "@/database/pgsql";
import {
  requireAuth,
  requireValidId,
  tracedError,
  type RouteParamsContext,
  withErrorHandler,
} from "@/lib/api-error";
import { isSharedImportedFileKey } from "@/lib/canvas/import-cache";
import { markerAssetKey, sanitizeMarkerAssetName } from "@/lib/marker/output";
import { ObjectNotFoundError, type ObjectStream } from "@/lib/storage/base";
import { getStorageProvider } from "@/lib/storage/init";
import { INLINE_IMAGE_TYPES, storedObjectHeaders } from "@/lib/storage/inline-content";

function dirname(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? "" : path.slice(0, idx);
}

// one GET per candidate instead of a HEAD and then a GET: each storage call is a
// round trip to R2, so probing first doubled the latency of every image served
async function openObject(key: string): Promise<ObjectStream | null> {
  try {
    return await getStorageProvider().getObjectStream(key);
  } catch (error) {
    if (error instanceof ObjectNotFoundError) return null;
    throw error;
  }
}

function assetResponse({ body, contentType }: ObjectStream): NextResponse {
  return new NextResponse(Readable.toWeb(body) as ReadableStream, {
    headers: {
      ...storedObjectHeaders(contentType, INLINE_IMAGE_TYPES),
      "Cache-Control": "private, max-age=60",
    },
  });
}

export const GET = withErrorHandler(
  async (request: NextRequest, { params }: RouteParamsContext<{ id: string }>) => {
    const session = await requireAuth();
    const { id } = await params;
    const noteId = requireValidId(id, "note ID");

    const assetName = sanitizeMarkerAssetName(
      request.nextUrl.searchParams.get("name") ?? "",
    );
    if (!assetName) return tracedError("Invalid asset name", 400);

    const [note] = await sql<
      { note_id: string; s3_key: string | null; imported_file_cache_id: string | null }[]
    >`
      SELECT note_id, s3_key, imported_file_cache_id
      FROM app.notes
      WHERE note_id = ${noteId}::uuid
        AND user_id = ${session.user_id}::uuid
        AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!note) return tracedError("Note not found", 404);

    // First check the canonical Marker image location.
    const marker = await openObject(markerAssetKey(session.user_id, noteId, assetName));
    if (marker) return assetResponse(marker);

    // Cached Marker assets are immutable and shared by content hash, but this
    // lookup is reachable only after the authenticated user-owned note check.
    if (note.imported_file_cache_id) {
      const [cachedAsset] = await sql<{ storage_key: string | null }[]>`
        SELECT storage_key FROM app.imported_file_cache_assets
        WHERE cache_id = ${note.imported_file_cache_id}::uuid AND name = ${assetName}
        LIMIT 1
      `;
      const cached = cachedAsset?.storage_key ? await openObject(cachedAsset.storage_key) : null;
      if (cached) return assetResponse(cached);
    }

    // Fallback for previously ingested assets stored as note attachments or
    // directly under note-scoped S3 paths.
    const [attachment] = await sql<{ s3_key: string | null }[]>`
      SELECT s3_key
      FROM app.attachments
      WHERE note_id = ${noteId}::uuid
        AND user_id = ${session.user_id}::uuid
        AND filename = ${assetName}
      ORDER BY created_at DESC
      LIMIT 1
    `;

    const candidates = new Set<string>();
    if (attachment?.s3_key) {
      candidates.add(attachment.s3_key);
    } else {
      candidates.add(`notes/${noteId}/${assetName}`);
      candidates.add(`notes/${noteId}/assets/${assetName}`);
      // a cached PDF's directory holds every user's cached files, so it is no
      // place to look for this note's assets. those resolve through the cache above
      const baseDir = note.s3_key && !isSharedImportedFileKey(note.s3_key)
        ? dirname(note.s3_key)
        : "";
      if (baseDir) {
        candidates.add(`${baseDir}/${assetName}`);
        candidates.add(`${baseDir}/assets/${assetName}`);
      }
    }

    for (const key of candidates) {
      const object = await openObject(key);
      if (object) return assetResponse(object);
    }
    return tracedError("Asset not found", 404);
  },
);
