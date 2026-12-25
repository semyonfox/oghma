-- when Canvas last confirmed this row, so a phone reminder can say how old it is.
-- nullable with no default, so this never rewrites the table
SET LOCAL lock_timeout = '3s';

ALTER TABLE app.assignments ADD COLUMN IF NOT EXISTS canvas_checked_at TIMESTAMPTZ;
