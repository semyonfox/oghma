SET LOCAL lock_timeout = '3s';

-- saved before the work goes to canvas, so "unclear" also covers a crash mid-send
CREATE TABLE IF NOT EXISTS app.pledge_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app.login(user_id) ON DELETE CASCADE,
  canvas_domain text NOT NULL,
  canvas_course_id bigint NOT NULL,
  canvas_assignment_id bigint NOT NULL,
  assignment_name text NOT NULL,
  pledge text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL DEFAULT 'unclear' CHECK (outcome IN ('unclear', 'sent', 'refused')),
  canvas_attempt integer,
  canvas_submission_id bigint,
  CHECK ((outcome = 'sent') = (canvas_attempt IS NOT NULL)),
  CHECK ((outcome = 'sent') = (canvas_submission_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_pledge_acceptances_assignment
  ON app.pledge_acceptances (user_id, canvas_domain, canvas_course_id, canvas_assignment_id);
