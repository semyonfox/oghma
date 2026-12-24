SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS app.assignment_file_explanations (
  user_id uuid NOT NULL REFERENCES app.login(user_id) ON DELETE CASCADE,
  note_id uuid NOT NULL,
  source_sha256 text NOT NULL,
  explanation jsonb NOT NULL,
  PRIMARY KEY (user_id, note_id),
  FOREIGN KEY (user_id, note_id) REFERENCES app.notes (user_id, note_id) ON DELETE CASCADE
);
