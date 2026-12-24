-- Canvas "available from" and "available until". nullable with no default, so
-- this only changes the catalogue and never rewrites the table
SET LOCAL lock_timeout = '3s';

ALTER TABLE app.assignments
  ADD COLUMN IF NOT EXISTS unlock_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lock_at TIMESTAMPTZ;
