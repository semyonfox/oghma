SET LOCAL lock_timeout = '3s';

ALTER TABLE app.study_exams
  ADD COLUMN IF NOT EXISTS estimated_hours DOUBLE PRECISION CHECK (estimated_hours >= 0);

ALTER TABLE app.time_blocks
  ADD COLUMN IF NOT EXISTS exam_id UUID REFERENCES app.study_exams(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_time_blocks_exam
  ON app.time_blocks (exam_id) WHERE exam_id IS NOT NULL;
