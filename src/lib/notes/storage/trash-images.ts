import sql from "@/database/pgsql";

export interface ShowingNote {
  id: string;
  title: string;
}

/**
 * Live notes that show an image from Trash, which breaks once it is deleted.
 * `rootId` limits this to one Trash bundle.
 */
export async function listNotesShowingTrash(
  userId: string,
  rootId: string | null,
): Promise<ShowingNote[]> {
  const images = await sql<{ s3_key: string }[]>`
    SELECT attachment.s3_key
    FROM app.notes trashed
    JOIN app.attachments attachment
      ON attachment.note_id = trashed.note_id AND attachment.user_id = trashed.user_id
    WHERE trashed.user_id = ${userId}::uuid
      AND trashed.deleted_at IS NOT NULL
      AND (${rootId}::uuid IS NULL OR trashed.trash_root_id = ${rootId}::uuid)
      AND (attachment.mime_type IS NULL OR attachment.mime_type LIKE 'image/%')
  `;
  if (images.length === 0) return [];

  // reads each note with an uploaded image once, using the content trigram
  // index. one LIKE per key took over 20 s for a Trash of 1,000 images
  const encodedKeys = images.map((image) => encodeURIComponent(image.s3_key));
  return sql<ShowingNote[]>`
    SELECT note.note_id AS id, note.title
    FROM app.notes note
    WHERE note.user_id = ${userId}::uuid
      AND note.deleted_at IS NULL
      AND note.content LIKE '%/api/upload?path=%'
      AND EXISTS (
        SELECT 1
        FROM regexp_matches(note.content, '/api/upload[?]path=([A-Za-z0-9%._~!*-]+)', 'g') AS shown(path)
        WHERE shown.path[1] = ANY(${encodedKeys}::text[])
      )
    ORDER BY note.title, note.note_id
  `;
}
