SET LOCAL lock_timeout = '3s';

CREATE INDEX IF NOT EXISTS idx_chunks_keyword_search ON app.chunks
  USING gin (to_tsvector('english', text));
CREATE INDEX IF NOT EXISTS idx_notes_keyword_search ON app.notes
  USING gin (to_tsvector('english', COALESCE(NULLIF(TRIM(extracted_text), ''), NULLIF(TRIM(content), ''), '')))
  WHERE deleted_at IS NULL AND is_folder = false;
