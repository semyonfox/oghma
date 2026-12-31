-- keys for more services beside the openrouter one from 095, plus which one is in use.
-- a null ai_service keeps the old rule, a saved openrouter key is used, so existing keys
-- carry on and the previous version can run beside this one
SET LOCAL lock_timeout = '3s';

ALTER TABLE app.login
    ADD COLUMN IF NOT EXISTS ai_service TEXT
        CONSTRAINT login_ai_service_check CHECK (ai_service IN ('oghmanotes', 'openrouter', 'anthropic', 'openai')),
    ADD COLUMN IF NOT EXISTS anthropic_key TEXT,
    ADD COLUMN IF NOT EXISTS anthropic_key_verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS anthropic_key_error SMALLINT
        CONSTRAINT login_anthropic_key_error_check CHECK (anthropic_key_error IN (401, 402, 403)),
    ADD COLUMN IF NOT EXISTS openai_key TEXT,
    ADD COLUMN IF NOT EXISTS openai_key_verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS openai_key_error SMALLINT
        CONSTRAINT login_openai_key_error_check CHECK (openai_key_error IN (401, 402, 403));
