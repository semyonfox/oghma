# Launch Checklist

> **Status:** Active launch gate
> **Last reviewed:** 2026-12-31 (Canvas QA), 2026-12-03 (transactional email QA)
> **Source of truth for:** Readiness to invite beta users or enable paid checkout. Product sequencing lives in [roadmap.md](roadmap.md); prices and allowances live in [pricing.md](pricing.md).

Unchecked items are not assumed complete. Record evidence or a link when closing a gate.

## 1. Hard Beta Blockers

- [ ] Verify a real production Canvas PDF reaches extraction, indexing, Qdrant, and relevant search/chat retrieval.
  The [November deployment](../engineering/canvas-data-emergency-plan.md#first-response) enabled imports. Check the current app and worker before the [production Canvas check](#production-canvas-check). Keep [#304](https://github.com/semyonfox/oghma/issues/304) open until one PDF has evidence for the whole path.
  2027-01-01, from existing production records and counts only: completed chats retrieved and linked 13 imported Canvas PDFs between 6 October and 16 November. All 270 of their chunks have a searchable Qdrant point under the right owner and note. Still missing for one PDF: the search API returning it, and a person checking an answer against its page.
- [ ] Verify a production registration and password reset reach a controlled inbox and both links work.
  Production sends through Resend from an `oghmanotes.ie` sender. Prior account verification is recorded. The password-reset round trip remains pending. Welcome and import-complete mail are outside this check. [#305](https://github.com/semyonfox/oghma/issues/305)
- [ ] Rotate development and default auth/encryption secrets in both live environments.
  2026-11-13: no default values in either environment. Dev and prod had shared `JWT_SECRET`, `NEXTAUTH_SECRET` and `SERVER_ENCRYPTION_SECRET`. Jenkins `oghma-dev` #455 is running dev's own copies, and both stored dev Canvas tokens decrypt with the new key. Prod was left on the previous values. On prod those two auth secrets are the same string, and NextAuth falls back to `JWT_SECRET` (`src/auth.config.ts`). Provider keys and the R2 bucket are still shared between dev and prod (#306).
- [ ] Review `/privacy`, `/terms`, and `/cookies` against the actual providers, analytics, retention, and chat behavior.
- [ ] Back up PostgreSQL and object storage offsite; complete a restore rehearsal.
  2026-11-13: nightly Postgres, Qdrant and RustFS exports go offsite to B2, with a 48-hour freshness alarm. Prod files live in R2, which the backup does not copy.
  2027-01-01: the [database restore was practised](../operations/restore.md#practice-record-2027-01-01) from the offsite copy, and every table matched live. File storage is still to do.
- [x] Add basic uptime, disk, database, Qdrant, queue, and container/runtime health monitoring.
  2026-11-13: a Sentry uptime monitor checks `https://oghmanotes.ie/api/health` every 5 minutes. The dev monitor exists but is disabled on the current Sentry plan. Host metrics run in Netdata. Queue-age and stalled-job alerts are still missing (#328).
  2027-01-01: the production uptime monitor's latest checks all passed, and the backup alerts are on.
  2027-01-01, later: a timer now checks the production worker, job queue and Qdrant every 2 minutes and posts to Discord after three bad runs in a row. Its first four runs found no problems and took 1 to 4 seconds. Discord accepted one test message at 11:17 UTC, but Semyon hasn't confirmed seeing it. It doesn't cover dev. Netdata has a disk alarm, but its delivery is untested.
- [ ] Make long OCR, queue, and indexing waits explicit in the product.

## 2. Security And Data Protection

- [ ] Confirm credentials authentication is intentionally enabled and hide any unconfigured OAuth options.
- [ ] Confirm login rate limiting and repeated-failure behavior in the deployed runtime.
- [ ] Keep PostgreSQL, Redis, Qdrant, and object storage off the public network.
- [ ] Confirm browser object access uses presigned or proxied URLs and private buckets.
- [ ] Review Cloudflare tunnel, proxy, WAF, and rate-limit rules for auth, upload, Canvas, contact, and chat endpoints.
- [ ] Store production secrets only in the selected runtime secret store or protected Jenkins environment files.
- [ ] Verify account deletion, grace-period recovery, and user export end to end. Deleting an account deactivates it at once, and the worker's daily purge erases it 30 days later (#612). Recovery inside those 30 days is a manual support step with no tooling yet.
- [ ] Verify that the privacy policy covers stored chats, model evaluation, lead capture, first-party analytics, and retention periods.
- [ ] Confirm the no-analytics-cookie posture in [anonymous usage counts](../engineering/anonymous-telemetry.md) matches the deployed site before deciding whether consent UI is required. The cookie notice describes language and theme preferences as browser storage; it should name the `ogma-locale` and `ogma-theme` cookies.
- [ ] Maintain a current processor and data-residency inventory for the actual launch stack.

## 3. Current Beta Infrastructure

- [ ] Confirm the production and development Jenkins environment files contain the required values without defaults.
- [ ] Confirm `DATABASE_URL` uses the application role and `MIGRATION_DATABASE_URL` uses the migrator role.
- [ ] Apply every migration in `database/migrations/` and verify the schema-migration ledger.
- [ ] Verify Qdrant has the correct per-environment collection, vector size, payload indexes, and backup/rebuild procedure. The rebuild steps are in the [vector index runbook](../operations/vector-index.md).
- [ ] Verify RustFS or the selected S3-compatible bucket from both app and worker containers.
- [ ] Verify Redis/BullMQ connectivity and healthy app and worker containers.
- [ ] Confirm the selected direct-extraction and Marker/OCR fallback behavior.
- [ ] Verify domain, TLS, Cloudflare tunnel, and health routes from outside the home network.
- [ ] Document capacity and failure behavior for the home ISP while the homelab remains user-facing.

Current homelab operations belong in the [homelab runbook](../../infra/HOMELAB.md); do not duplicate container commands here.

## 4. Launch-Target Infrastructure

- [ ] Select the final web runtime and verify all Node/App Router features on it.
- [ ] Select and load-test the relational database, Qdrant deployment, queue/Redis service, object storage, and worker runtime as one system.
- [ ] Test migrations with separate pooled application and administrative connections.
- [ ] Test uploads, downloads, presigned URLs, metadata, and vault import/export against the selected S3-compatible storage.
- [ ] Test queue retry, stalled-job, cancellation, and oldest-job-age behavior under import load.
- [ ] Benchmark temporary GPU startup, batch processing, timeout, retry, and shutdown behavior.
- [ ] Document migration, rollback, backup, restore, and provider-failure procedures before moving paid users.

The selected provider split and migration records belong in the [infrastructure index](../../infra/README.md), not in this checklist.

## 5. Manual Product QA

Run these against the environment users will receive:

- [ ] Complete the production transactional email check below.
- [ ] Create and edit a note; reload and verify persistence.
- [ ] Upload and view a PDF.
- [ ] Complete the production Canvas check below. With imports enabled and approved, also verify a separate PDF that needs OCR.
- [ ] Generate and review flashcards.
- [ ] Create and complete a planning/time-block action.
- [ ] Export and re-import a small vault.
- [ ] Exercise friendly error and cancellation paths.
- [ ] Check the main flows on a phone and with keyboard navigation.
- [ ] Delete a test account and confirm the account is deactivated, every session cookie is cleared, the calendar feed, reset, verification and Canvas tokens are revoked, and queued Canvas and study jobs are cancelled. Check the purge removes it after the 30-day grace period.

### Local launch checks

Use a disposable e2e checkout with `LAUNCH_BASE_URL` unset. The [local checks](../../scripts/e2e/launch/runtime.ts)
start and stop their own standalone app and worker. The [port](../../scripts/e2e/lib/env.ts)
defaults to 3310 outside linked worktrees. The local Canvas check sets
`CANVAS_CONTENT_IMPORT=on` for the fixture and uses a synthetic digital PDF. The email
command captures both messages through Mailpit and compares their action tokens
with the app and worker output. Run the commands one at a time.

```bash
cp .env.e2e.example .env.e2e
npm ci
docker compose -f docker-compose.e2e.yml build fake-ai
npm run e2e:services:up
npm run e2e:reset
npm run e2e:install
NODE_ENV=production E2E_LAUNCH_FIXTURES=1 node --experimental-strip-types scripts/e2e/run-with-env.ts npm run build
cp -r public .next/standalone/
cp -r .next/static .next/standalone/.next/
npm run e2e:launch:canvas
npm run e2e:launch:email
```

### Production Canvas check

Use an authorised QA account on `https://oghmanotes.ie`. Have the operator
[verify the app and worker](../engineering/canvas-data-emergency-plan.md#first-response)
first. Do not change the switch for this check.

- **For a fresh import**, confirm approval and check that both processes
  have imports enabled. Select one small test course in **Settings > Canvas**.
  Use a new PDF with unique selectable text.
  Choose **Import selected courses**, review **Canvas import estimate** and
  choose **Import now**. Follow the [worker checks](../operations/import-worker.md#production-import-qa)
  for that file through extraction, indexing and Qdrant.
- **Otherwise, check retrieval only** with an existing QA PDF. Record any
  unverified stages. If there is no suitable PDF, leave the check open.

| Check the same PDF throughout | Expected result |
|---|---|
| 1. Open the `.md` note beside the PDF and pick a distinctive phrase near the start. | The extracted text matches the PDF. |
| 2. Search for the phrase. | The note appears under **Notes**. A keyword match alone does not verify semantic search. |
| 3. Check [semantic search](../../src/app/api/search/route.ts) with the launch script below or the signed-in search API in `mode=semantic`. | A semantic result contains the extracted note's ID and a snippet matching the phrase. |
| 4. In **AI Chat**, enable **Search my notes** and ask a question only this PDF answers. Open the citation. | The answer is supported by the passage in the extracted note or its [original PDF](../../src/lib/chat/chunk-search.ts). |

`npm run e2e:launch:canvas` [checks an existing note](../../scripts/e2e/launch/canvas.ts)
when `LAUNCH_BASE_URL=https://oghmanotes.ie`. Supply `LAUNCH_EMAIL`,
`LAUNCH_PASSWORD`, `LAUNCH_CANVAS_NOTE_ID` (the extracted note),
`LAUNCH_CANVAS_QUERY` and `LAUNCH_CANVAS_QUESTION` privately. It sends a
chat message and does no remote import. The script expects a link to the
exact note ID. On builds with [#1050](https://github.com/semyonfox/oghma/pull/1050),
chat can cite the original PDF or a page instead. Open the link to check
the passage if the script rejects that citation.

Record the date, stage outcomes and any gap on [#304](https://github.com/semyonfox/oghma/issues/304).
Keep identifiers, content and credentials out of the evidence.

### Production transactional email check

Closes [#305](https://github.com/semyonfox/oghma/issues/305). Use an inbox you
control and an address with no account yet. A `+alias` works. Use a private
window.

| Do this on `https://oghmanotes.ie` | You should see |
|---|---|
| 1. Register the address. | **Check your email**. A message called **Verify your email address** arrives from an `oghmanotes.ie` sender. |
| 2. Open its link, choose a password and click **Verify email**. | **Email verified!**, then your notes. |
| 3. Sign out, click **Forgot password?** and enter the address. | A message called **Password Reset Request** from the same sender. |
| 4. Open its link and set a different password. | **Password reset successful!**, then the sign-in page. |
| 5. Sign in with the password from step 2, then with the new one. | The first is refused. The second works. |
| 6. In the Resend dashboard, look at both messages. | Both say **Delivered**. |
| 7. On the server, run the command below. | `0` |

```bash
docker logs --since 30m oghma-prod 2>&1 | grep -cE "verification email|reset email failed"
```

A failed send logs `errorCode` and `status`, never the address or the link. Delete
the test account from **Settings > Danger Zone** afterwards.

`npm run e2e:launch:email` runs steps 1 to 5 from a script on a machine with a
screen. Set `LAUNCH_BASE_URL=https://oghmanotes.ie` and `LAUNCH_EMAIL`.

## 6. Monitoring And Operations

- [ ] Alert on app and worker health, crash loops, and failed deployments.
- [ ] Alert on disk, PostgreSQL health, connection pressure, migration failure, and backup failure.
- [ ] Monitor Qdrant availability, collection size, memory, latency, and rebuild readiness.
- [ ] Alert on BullMQ queue age, failed and stalled jobs, retries, and Redis connectivity.
- [ ] Monitor object growth, upload/download errors, and unusual operation volume.
- [ ] Monitor transactional-email delivery and errors.
- [ ] Monitor AI, OCR/GPU, storage, database, and payment-provider usage or spend.
- [ ] Capture actionable frontend and API failures with an App Router-compatible error-monitoring setup if one is selected.
- [ ] Name an incident owner and document the first response for data loss, auth failure, and stuck imports.

## 7. Product And Messaging

- [ ] Audit the public site against [positioning.md](positioning.md); remove or label unfinished features.
- [ ] Make beta status and a real contact path visible.
- [x] Give an empty workspace a clear first action. The first-login welcome note and dialog shipped in a9df3ae0 (#314).
- [ ] Show page estimates, allowance impact, and confirmation before a large Canvas import.
- [ ] Explain when a job is queued, extracting, indexing, complete, failed, or cancelled.
- [ ] Replace raw errors, dead buttons, and ambiguous “coming soon” actions.
- [ ] Keep the public pricing page aligned only with [pricing.md](pricing.md).

## 8. Analytics Readiness

- [ ] Complete the deployment checks for [anonymous usage counts](../engineering/anonymous-telemetry.md). The older acquisition design is [retired](../history/2026-10-04-growth-analytics-retired.md).

## 9. Company And Payments

- [ ] Complete the applicable paid-launch prerequisites in [company-admin.md](company-admin.md).
- [ ] Reconfirm the accepted [payment processor decision](../decisions/2026-06-11-payment-processor.md), product eligibility, and current terms.
- [ ] Finalise entitlements and allowances in [pricing.md](pricing.md).
- [ ] Keep provider customer/subscription identifiers and billing state in the local database.
- [ ] Implement and test checkout, webhook idempotency, subscription changes, payment failures, cancellation, refunds, and the customer portal.
- [ ] Gate paid features from verified local billing state rather than synchronous provider calls.
- [ ] Test the complete payment lifecycle in test mode before enabling live checkout.

No price or company-formation detail should be duplicated in this checklist.

## 10. Rollout

- [ ] Confirm each target institution permits the Canvas connection method and user-token flow before marketing there.
- [ ] Choose invite-only or open registration and document the load/support implication.
- [ ] Identify an initial cohort willing to report failures and complete interviews.
- [ ] Provide a monitored feedback and support channel.
- [ ] Confirm the team can inspect registrations, imports, queues, analytics, logs, and backups without unsafe production access.
- [ ] Define the pause condition for imports or signups if capacity, cost, or data safety degrades.

## Exit Criteria

Invite beta users only when the hard blockers, security controls, current-stack checks, manual core flow, backup/restore path, and minimum monitoring are complete.

Enable paid checkout only after the beta gates plus company, processor, entitlement, billing-lifecycle, refund, and launch-target infrastructure checks are complete.
