SET LOCAL lock_timeout = '3s';

-- what an import will do, shown before it adds anything. the worker only
-- imports once confirmed_at is set
CREATE TABLE IF NOT EXISTS app.vault_import_plans (
  job_id uuid PRIMARY KEY REFERENCES app.canvas_import_jobs(id) ON DELETE CASCADE,
  plan jsonb NOT NULL,
  confirmed_at timestamptz,
  undone_at timestamptz
);

-- every note and folder an import made, so it can be undone, and so a later
-- import and [[links]] can find a note by its path in the vault. job_id has no
-- foreign key because the note outlives the job
CREATE TABLE IF NOT EXISTS app.vault_import_items (
  user_id uuid NOT NULL,
  note_id uuid NOT NULL,
  job_id uuid NOT NULL,
  -- both null for folders
  vault_path text,
  content_hash text,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, note_id),
  FOREIGN KEY (user_id, note_id) REFERENCES app.notes (user_id, note_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_vault_import_items_job
  ON app.vault_import_items (user_id, job_id);
