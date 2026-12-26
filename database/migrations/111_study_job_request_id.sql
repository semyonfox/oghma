-- the request that queued the job, so its log lines and errors carry the id a user can quote.
-- null for work the reconciler starts, and the previous version ignores the column
SET LOCAL lock_timeout = '3s';

ALTER TABLE app.study_jobs ADD COLUMN IF NOT EXISTS request_id TEXT;
