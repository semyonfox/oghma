SET LOCAL lock_timeout = '3s';

-- the oldest databases created this column NOT NULL. deleting an account and resetting
-- a password both clear it, so both failed there. a no-op where it is already nullable
ALTER TABLE app.login ALTER COLUMN calendar_export_token DROP NOT NULL;
