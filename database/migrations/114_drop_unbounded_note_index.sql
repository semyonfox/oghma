SET LOCAL lock_timeout = '3s';

-- 403 is a key without access to the model, which 112 allowed for the other services only
ALTER TABLE app.login
    DROP CONSTRAINT IF EXISTS login_openrouter_key_error_check,
    ADD CONSTRAINT login_openrouter_key_error_check CHECK (openrouter_key_error IN (401, 402, 403));

-- a note whose word list passes 1 MB can't be saved while this index exists.
-- 115 builds the replacement, so this lock on reading notes is not held for that long
DROP INDEX IF EXISTS app.idx_notes_keyword_search;
