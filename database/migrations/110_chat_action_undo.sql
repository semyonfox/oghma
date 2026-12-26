-- what the user was shown, how to put it back, and when they did.
-- all nullable, so the previous version ignores them
SET LOCAL lock_timeout = '3s';

ALTER TABLE app.chat_tool_actions
  ADD COLUMN IF NOT EXISTS preview JSONB,
  ADD COLUMN IF NOT EXISTS undo JSONB,
  ADD COLUMN IF NOT EXISTS undone_at TIMESTAMPTZ;
