SET LOCAL lock_timeout = '3s';

ALTER TABLE app.login
    ADD COLUMN IF NOT EXISTS openrouter_key TEXT,
    ADD COLUMN IF NOT EXISTS openrouter_key_verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS openrouter_key_error SMALLINT
        CONSTRAINT login_openrouter_key_error_check CHECK (openrouter_key_error IN (401, 402));
