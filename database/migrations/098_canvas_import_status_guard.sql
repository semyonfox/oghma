-- canvas_imports.status is written from many places across the import,
-- recovery, marker and trash code, each with its own copy of the status list.
-- This puts the lifecycle in the database so a typo or a stale worker cannot
-- write a status nothing reads, or move a finished row back into flight.
-- The table mirrors CANVAS_IMPORT_TRANSITIONS in src/lib/canvas/import-state.ts.
SET LOCAL lock_timeout = '3s';

-- NOT VALID so a forgotten legacy value cannot block the deploy. New writes
-- are checked straight away and the validation below upgrades it when clean.
ALTER TABLE app.canvas_imports DROP CONSTRAINT IF EXISTS canvas_imports_status_check;
ALTER TABLE app.canvas_imports ADD CONSTRAINT canvas_imports_status_check CHECK (status IN (
    'pending', 'downloading', 'processing', 'indexing', 'pending_extract', 'pending_retry',
    'pending_marker', 'pending_cache', 'complete', 'error', 'forbidden', 'cancelled'
)) NOT VALID;

DO $$
BEGIN
    ALTER TABLE app.canvas_imports VALIDATE CONSTRAINT canvas_imports_status_check;
EXCEPTION WHEN check_violation THEN
    RAISE WARNING 'canvas_imports has legacy status values, status check stays NOT VALID';
END;
$$;

CREATE OR REPLACE FUNCTION app.guard_canvas_import_status() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    -- a legacy row outside the vocabulary may move to any valid status
    IF OLD.status NOT IN ('complete', 'error', 'forbidden', 'cancelled') THEN
        RETURN NEW;
    END IF;
    IF (OLD.status = 'complete' AND NEW.status = 'complete')
        OR (OLD.status = 'error' AND NEW.status IN ('pending', 'downloading', 'forbidden'))
        OR (OLD.status = 'forbidden' AND NEW.status IN ('pending', 'downloading', 'error'))
        OR (OLD.status = 'cancelled' AND NEW.status IN ('pending', 'downloading', 'forbidden', 'error'))
    THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'illegal canvas import transition % -> %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation', TABLE = 'canvas_imports', SCHEMA = 'app';
END;
$$;

DROP TRIGGER IF EXISTS canvas_imports_status_guard ON app.canvas_imports;
CREATE TRIGGER canvas_imports_status_guard BEFORE UPDATE OF status ON app.canvas_imports
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION app.guard_canvas_import_status();
