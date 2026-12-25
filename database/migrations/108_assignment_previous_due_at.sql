-- the due date the student last saw, kept while Canvas shows a different one.
-- nullable with no default, so this never rewrites the table
SET LOCAL lock_timeout = '3s';

ALTER TABLE app.assignments ADD COLUMN IF NOT EXISTS previous_due_at TIMESTAMPTZ;
