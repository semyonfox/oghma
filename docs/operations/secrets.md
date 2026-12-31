# Secrets Policy

> Status: Active security policy
>
> Audience: Maintainers and deployment operators
>
> Last verified: 2026-08-12 against `Jenkinsfile` and current runtime paths

This repository must not contain live credentials. It may contain only
obviously non-secret examples and templates.

## Runtime Source

Jenkins loads the current app and worker environments from:

- `/home/semyon/server-stacks/jenkins/env/oghma-dev.env`
- `/home/semyon/server-stacks/jenkins/env/oghma-prod.env`

Those files are deployment inputs, not files to copy into this repository.
Persistent-stack secrets and recovery procedures belong to the private
`server-stacks` repository. Its authoritative document is
`server-stacks/docs/security/SECRETS.md`.

Do not duplicate password-vault recovery steps, secret values, or private
inventory in this public/application repository.

## Handling Rules

- Do not print, paste, log, summarize, or screenshot secret values.
- Do not open a runtime env file merely to discover which variables exist; use
  the tracked templates first.
- Do not ask an agent to search a password manager or private env files without
  explicit task-specific authorization.
- Never commit filled `.env` files, API responses containing credentials,
  database dumps, cookies, OAuth tokens, Canvas tokens, or private keys.
- Use the least-privileged credential for each service and environment.
- Keep development and production credentials separate.
- Treat pre-authenticated object-storage and Canvas download URLs as secrets
  until they expire.
- Redact values from terminal output, CI logs, support tickets, and incident
  notes.

## File Protection

Runtime env files should be owned by the deployment account and readable only
by the minimum required principal. The expected file mode is `0600`, with
parent directories restricted appropriately.

Permission checks may inspect path, owner, group, and mode only. They must not
read file contents. Fix permissive modes through the private operations
workflow and confirm that Jenkins can still read the files afterward.

## Adding or Changing a Variable

1. Add a blank or clearly fake entry to the appropriate tracked example or
   template.
2. Document its purpose without giving a real value or derivation recipe.
3. Add the real value through the private deployment workflow.
4. Verify that the app and worker receive the same value when both need it.
5. Deploy to development and exercise the affected path.
6. Confirm logs and error messages do not expose the value.
7. Promote through the normal `dev` to `main` flow.
8. Update the private source-of-truth record after successful rotation.

Do not make an application repository commit depend on retrieving a specific
secret from a named password-vault item.

## Rotation

Rotate a credential when:

- it appears in Git history, logs, chat, screenshots, tickets, or build output;
- a device, account, or collaborator with access is lost or removed;
- provider scope changes;
- the provider reports compromise or suspicious use;
- the private runbook's scheduled rotation policy requires it.

For a coordinated rotation:

1. Identify every consumer without printing the old value.
2. Create a least-privileged replacement.
3. update private runtime configuration;
4. redeploy and verify the affected integration;
5. revoke the old credential;
6. verify that rollback instructions do not restore the revoked value;
7. record the rotation in the private audit trail.

If a committed secret is discovered, removing the current line is not enough.
Revoke it first, then follow the private incident procedure for history and
artifact cleanup.

## Review Checklist

- Tracked files contain placeholders only.
- Runtime paths match `AGENTS.md` and the live pipelines named in [HOMELAB.md](../../infra/HOMELAB.md).
- Runtime env permissions are restricted.
- Dev and production use different credentials where supported.
- Tokens have only the permissions required by their consumer.
- Logs, tests, fixtures, and error responses contain no secret values.
- The private `server-stacks` runbook remains the sole recovery source.
- Retired credentials are revoked, not merely unused.

## Personal AI keys

In AI Settings a person can save a key for OpenRouter, Anthropic or OpenAI and switch between the saved keys and OghmaNotes AI. The services live in one table, `src/lib/personal-ai.ts`, with a fixed address, model, key header and error rules for each. There are no custom addresses, because the server would then call any URL a person typed.

| Service | Model | What it keeps |
| --- | --- | --- |
| OpenRouter | The server's configured model | Every request asks for zero data retention |
| Anthropic | `claude-sonnet-5-6` | [Normally deleted within 30 days, flagged content up to 2 years](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data) |
| OpenAI | `gpt-6-luna` with `store: false` | [Abuse logs normally up to 30 days](https://developers.openai.com/api/docs/guides/your-data) |

Zero data retention applies to OpenRouter only. A normal Anthropic or OpenAI key doesn't have it.

Saving or testing a key sends one tiny real request to the chosen model, billed to that key. A key with no credit or no access to the model fails there. A balance that is nearly empty can still pass the test and run out later.

Personal keys use the same per-user encryption as Canvas credentials. The app and worker decrypt the key just before each request and check that it hasn't been removed or replaced, so a running generation stops at its next request. Switching service applies to the next generation. The settings route returns only which service is in use, when a key last worked and why it last failed. Removing a key or deleting the account clears the encrypted value and its metadata.

The service in use pays for chat, including answers over retrieved notes, quiz generation and assistance, section summaries and cards, assignment explanations, and study-map topic and exam-paper generation. The optional generative study classifier also uses it. Personal study-map requests bypass shared generation caches. Embeddings (search and indexing), Marker (reading PDFs) and Jev (sorting files into study map topics) always use platform credentials, and AI Settings says so. Chat titles come from the first message and there is no reranking, so neither calls a model.

Any failure with a personal key fails that generation, says why and offers the switch to OghmaNotes AI. It never switches by itself. A wrong key, no credit and no access to the model are saved with the key. A rate limit, an outage and a refused answer are only shown, after the SDK has retried the ones worth retrying.

### Thinking and limits

Callers describe reasoning in OpenRouter's terms and `src/lib/user-llm.ts` translates it. Claude Sonnet 5.6 can't turn thinking off, so off becomes its lowest effort. Thinking counts towards the output limit on both services, so the limit is raised to 25,000 tokens.

### Migration and rollback

Migration `112_personal_ai_services.sql` only adds columns to `app.login`. OpenRouter keys stay in the columns from migration 095, and an empty `ai_service` means a saved OpenRouter key is used, as before.

Leave the columns in place. The previous version uses any saved OpenRouter key, even if the person chose another service. That could send their notes to OpenRouter and charge them for the request.

**1. Before rolling back, check who would switch to OpenRouter.**

```sql
SELECT count(*) FROM app.login
WHERE deleted_at IS NULL AND openrouter_key IS NOT NULL
  AND ai_service IN ('oghmanotes', 'anthropic', 'openai');
```

Get approval before each step that writes to the database. If the count is zero, deploy the previous version and go to step 3.

**2. If the count is positive, set those OpenRouter keys aside before rolling back.** The previous version will use OghmaNotes AI for these accounts. This includes people who chose Anthropic or OpenAI.

```sql
BEGIN;
CREATE TABLE app.rollback_openrouter_keys (
  user_id UUID PRIMARY KEY REFERENCES app.login (user_id) ON DELETE CASCADE,
  openrouter_key TEXT NOT NULL,
  openrouter_key_verified_at TIMESTAMPTZ,
  openrouter_key_error SMALLINT
);
WITH chosen AS (
  SELECT user_id, openrouter_key, openrouter_key_verified_at, openrouter_key_error
  FROM app.login
  WHERE deleted_at IS NULL AND openrouter_key IS NOT NULL
    AND ai_service IN ('oghmanotes', 'anthropic', 'openai')
  FOR UPDATE
)
INSERT INTO app.rollback_openrouter_keys SELECT * FROM chosen;
UPDATE app.login l
SET openrouter_key = NULL, openrouter_key_verified_at = NULL, openrouter_key_error = NULL
FROM app.rollback_openrouter_keys k WHERE k.user_id = l.user_id;
COMMIT;
```

Now deploy the previous version.

**3. Clear keys for deleted accounts only.** The previous version leaves Anthropic and OpenAI keys behind when someone deletes their account. Run this daily during the rollback and once more after deploying the newer version again.

```sql
UPDATE app.login
SET anthropic_key = NULL, anthropic_key_verified_at = NULL, anthropic_key_error = NULL,
    openai_key = NULL, openai_key_verified_at = NULL, openai_key_error = NULL,
    ai_service = NULL
WHERE deleted_at IS NOT NULL
  AND (anthropic_key IS NOT NULL OR openai_key IS NOT NULL OR ai_service IS NOT NULL);
```

If you used step 2, also remove the saved copies for deleted accounts each time.

```sql
DELETE FROM app.rollback_openrouter_keys k USING app.login l
WHERE l.user_id = k.user_id AND l.deleted_at IS NOT NULL;
```

**4. Restore the keys if you used step 2.** Once the newer version is running and you have repeated step 3, restore the saved keys. Keep any replacement key the person saved in the meantime.

```sql
BEGIN;
UPDATE app.login l
SET openrouter_key = k.openrouter_key, openrouter_key_verified_at = k.openrouter_key_verified_at,
    openrouter_key_error = k.openrouter_key_error
FROM app.rollback_openrouter_keys k
WHERE k.user_id = l.user_id AND l.deleted_at IS NULL AND l.openrouter_key IS NULL;
DROP TABLE app.rollback_openrouter_keys;
COMMIT;
```
