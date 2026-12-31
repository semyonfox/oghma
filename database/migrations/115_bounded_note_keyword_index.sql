SET LOCAL lock_timeout = '3s';

-- Postgres refuses a tsvector over 1 MB. the worst text we could make needs about 8 bytes a
-- character (long hyphenated words in 4-byte letters), so 100,000 characters always fit.
-- searchChatChunks has to use the same expression and limit
CREATE INDEX IF NOT EXISTS idx_notes_keyword_start ON app.notes
  USING gin (to_tsvector('english', LEFT(COALESCE(NULLIF(TRIM(extracted_text), ''), NULLIF(TRIM(content), ''), ''), 100000)))
  WHERE deleted_at IS NULL AND is_folder = false;
