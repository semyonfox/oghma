SET LOCAL lock_timeout = '3s';

ALTER TABLE app.time_blocks
  ADD COLUMN IF NOT EXISTS planned BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS app.study_plans (
  user_id UUID PRIMARY KEY REFERENCES app.login(user_id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT false,
  timezone TEXT NOT NULL DEFAULT 'Europe/Dublin',
  study_start TIME NOT NULL DEFAULT '10:00',
  study_end TIME NOT NULL DEFAULT '18:00',
  days INTEGER[] NOT NULL DEFAULT '{1,2,3,4,5}',
  block_minutes INTEGER NOT NULL DEFAULT 60 CHECK (block_minutes IN (30,60,90,120)),
  daily_minutes INTEGER NOT NULL DEFAULT 180 CHECK (daily_minutes BETWEEN 30 AND 720),
  busy_calendar_url TEXT,
  busy_error BOOLEAN NOT NULL DEFAULT false,
  planned_at TIMESTAMPTZ,
  shortfalls JSONB NOT NULL DEFAULT '[]'::jsonb,
  CHECK (study_start < study_end),
  CHECK (cardinality(days) BETWEEN 1 AND 7 AND days <@ ARRAY[0,1,2,3,4,5,6])
);
