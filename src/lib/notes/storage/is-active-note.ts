import sql from "@/database/pgsql";

export async function isActiveNote({ noteId, userId }: { noteId: string; userId: string }) {
  const [note] = await sql`
    SELECT note_id
    FROM app.notes
    WHERE note_id = ${noteId}::uuid
      AND user_id = ${userId}::uuid
      AND deleted_at IS NULL
    LIMIT 1
  `;
  return Boolean(note);
}
