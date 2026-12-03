SET LOCAL lock_timeout = '3s';

ALTER TABLE app.quiz_questions
  ADD COLUMN IF NOT EXISTS anki_guid TEXT,
  ADD COLUMN IF NOT EXISTS anki_ordinal INTEGER,
  ADD COLUMN IF NOT EXISTS anki_tags TEXT[];

CREATE UNIQUE INDEX IF NOT EXISTS uq_quiz_questions_anki_card
  ON app.quiz_questions (user_id, anki_guid, anki_ordinal)
  WHERE anki_guid IS NOT NULL;
