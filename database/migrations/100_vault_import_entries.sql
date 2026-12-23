-- One row per ZIP entry an unfinished vault import has already published.
-- Starting the same archive again reads these to skip or finish each file, and
-- the primary key stops two workers publishing one entry twice. Completing the
-- import deletes them. Additive: older workers never read the table.
SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS app.vault_import_entries (
  user_id uuid NOT NULL,
  archive_fingerprint text NOT NULL,
  entry_index integer NOT NULL,
  note_id uuid NOT NULL,
  -- null while text extraction or indexing is still owed
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, archive_fingerprint, entry_index),
  -- a permanently deleted note stops counting as imported
  FOREIGN KEY (user_id, note_id) REFERENCES app.notes (user_id, note_id) ON DELETE CASCADE
);

-- keeps that cascade from scanning the table once per deleted note
CREATE INDEX IF NOT EXISTS idx_vault_import_entries_note
  ON app.vault_import_entries (user_id, note_id);
