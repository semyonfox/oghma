SET LOCAL lock_timeout = '3s';

ALTER TABLE app.assignments ADD COLUMN IF NOT EXISTS canvas_domain TEXT;

-- the current connection is the only evidence for legacy rows. backfill once
-- so a later reconnect cannot relabel rows whose instance was unknown
DO $$
BEGIN
    IF to_regclass('app.uq_assignments_user_canvas_instance') IS NULL THEN
        UPDATE app.assignments a
        SET canvas_domain = l.canvas_domain
        FROM app.login l
        WHERE a.user_id = l.user_id AND a.source = 'canvas'
          AND a.canvas_domain IS NULL
          AND l.canvas_domain IS NOT NULL AND l.canvas_token IS NOT NULL;
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_assignments_user_canvas_instance
    ON app.assignments (user_id, canvas_domain, canvas_assignment_id)
    NULLS NOT DISTINCT
    WHERE canvas_assignment_id IS NOT NULL;

DROP INDEX IF EXISTS app.uq_assignments_user_canvas;
