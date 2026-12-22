-- Indexes for lookups that scanned a user's whole history on hot paths.
-- Every one is partial on a small subset, so the builds stay short, but the
-- runner is transactional (no CONCURRENTLY): lock acquisition must fail fast.
SET LOCAL lock_timeout = '3s';

-- worker completion and ingestion status look an import up by its note
CREATE INDEX IF NOT EXISTS idx_canvas_imports_note
  ON app.canvas_imports (note_id) WHERE note_id IS NOT NULL;

-- fair dispatch counts each candidate user's in-flight and downstream rows
-- once per pending row. The predicates match import-scheduler.ts exactly.
CREATE INDEX IF NOT EXISTS idx_canvas_imports_user_dispatched
  ON app.canvas_imports (user_id)
  WHERE dispatched_at IS NOT NULL AND status IN ('pending', 'downloading', 'processing');
CREATE INDEX IF NOT EXISTS idx_canvas_imports_user_downstream
  ON app.canvas_imports (user_id) WHERE status IN ('pending_extract', 'indexing');

-- ON DELETE SET NULL foreign keys: without these, deleting an import or a
-- note scans app.notes once per deleted row
CREATE INDEX IF NOT EXISTS idx_notes_canvas_import_fk
  ON app.notes (canvas_import_id) WHERE canvas_import_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notes_cloned_from
  ON app.notes (cloned_from) WHERE cloned_from IS NOT NULL;

-- latest job per user and type, read by canvas and vault status on page load
CREATE INDEX IF NOT EXISTS idx_canvas_import_jobs_user_type_created
  ON app.canvas_import_jobs (user_id, type, created_at DESC);
