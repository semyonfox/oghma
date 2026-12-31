# Import Worker Runbook

> Status: Active workload runbook
>
> Audience: OghmaNotes operators and import-pipeline maintainers
>
> Last verified: 2026-08-12 against the worker, queue facade, R2 browser upload,
> Jenkinsfile, and tracked environment templates. Worker helpers, healthcheck,
> retention and vault recovery rechecked 2026-10-16 after the domain audit
> fixes landed on `dev` (#633, #634).

This runbook covers Canvas import, extraction retry, and vault import/export
workloads. General container deployment, migrations, and rollback belong in
[the homelab runtime guide](../../infra/HOMELAB.md).

## Runtime Shape

| Concern                  | Current implementation                                                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Worker process           | `npm run worker`, which starts `src/lib/canvas/worker-entry.ts`; its consumer, periodic-task, heartbeat and maintenance helpers are in `src/lib/worker/` |
| Job state                | `app.canvas_import_jobs`, including its vault-specific job columns                                                                               |
| Queue facade             | `src/lib/queue.ts`                                                                                                                               |
| Current homelab provider | Redis/BullMQ                                                                                                                                     |
| Optional provider        | Cloudflare Queues HTTP publish/pull when `QUEUE_PROVIDER=cloudflare`                                                                             |
| Object storage           | S3-compatible provider selected by the `STORAGE_*` environment                                                                                   |
| Vector storage           | Qdrant, with per-environment collections injected by Jenkins                                                                                     |
| Extraction               | Local parsers first; Marker uses direct `MARKER_API_URL` or provider-neutral serverless dispatch, and remains gated by `MARKER_OCR_ENABLED` |

The queue provider is selected through the facade. API routes and workers
should not bypass it with provider-specific calls.

## Queue Names and Jobs

`src/lib/queue.ts` prefixes queue names. Jenkins currently supplies:

| Environment | Prefix      | Canvas queue              | Retry queue               | Marker dispatch queue         |
| ----------- | ----------- | ------------------------- | ------------------------- | ----------------------------- |
| Production  | `oghma`     | `oghma-canvas-import`     | `oghma-extract-retry`     | `oghma-marker-dispatch`       |
| Development | `oghma-dev` | `oghma-dev-canvas-import` | `oghma-dev-extract-retry` | `oghma-dev-marker-dispatch`   |

The Canvas queue handles `canvas-discover`, `canvas-file`, `canvas-extract`,
`extract`, `note-reindex`, `marker-complete`, `marker-failed`, `vault-import`,
and `vault-export`. The queue is still named `canvas-import`, but no job of
that type has been produced since the split pipeline and the worker no longer
handles one, so a stray message is logged as unknown.
`marker-dispatch` has its own queue and concurrency because cold-start plus
conversion must not occupy the general import lane. New delayed
extraction retries return to the Canvas queue so fresh and retried work share
worker capacity. The retry queue consumer remains enabled to drain messages
created before this change.

Canvas per-file work is released by a database-backed weighted fair scheduler.
The `free`, `semester`, and `academic_year` service classes receive 1:3:5
shares, users rotate within a class, and up to two downloads per user are
dispatched at once. Discovery publishes files as soon as their rows commit.
The downloader hands stored files to a durable `pending_extract` stage; a
database poll republishes that stage after a lost enqueue and reclaims its
expired extraction claims. Each reclaim spends one of the file's four
extraction retries, so a file that keeps crashing the worker ends as a
retryable `error` instead of looping. New downloads pause
when eight files for that user await or run extraction. Paid entitlement comes from verified local
`app.login.import_service_class` state.

The worker also polls the database as a safety net for Canvas import/sync
discovery jobs that were accepted but not enqueued cleanly, and for durable
Canvas `pending_retry` rows whose retry publication was interrupted. Retried
Canvas messages carry the exact import-row and job IDs and are claimed before
they can index. It cannot reconstruct arbitrary direct-extraction or vault
payloads. That mechanism is recovery, not a substitute for queue health.

The same worker runs shared imported-file cache retention shortly after
startup and then daily, as part of its daily maintenance pass. The worker waits
for PostgreSQL to answer before it starts anything, so a host reboot does not
cost a day of maintenance. Consumers start first, so maintenance never delays
them. Each run purges up to 40 batches of 25
expired caches and tries each candidate once. A cache remains while any note references it, including a note retained
in Trash, or while a Canvas import is still in flight. After the final
reference is gone, `IMPORT_CACHE_RETENTION_DAYS` controls the additional
cache-only window before canonical vectors, Marker assets, and the shared PDF
are removed. This is application-managed, reference-aware cleanup; do not add
an object-store age lifecycle rule for `imports/shared/`.
An unreferenced cache that remains in `processing` for more than 24 hours is
treated as an interrupted import and follows that same bounded cleanup path.

It also finalizes expired Trash bundles and retries any Qdrant or private
object-storage cleanup that could not complete during a permanent deletion.
`TRASH_RETENTION_DAYS` defaults to 30 days; `RETENTION_CLEANUP_BATCH_SIZE`
bounds each daily pass. A trashed note still counts as a cache reference, so
its derived shared import data is eligible for cleanup only after Trash expiry
and the separate cache-retention window.

## Configuration Truth

There are three distinct values to discuss:

1. **Code default**: used only when the variable is absent.
2. **Tracked production-template value**: the conservative value in
   `.env.production.template`.
3. **Live value**: held in the private Jenkins env file and intentionally not
   reproduced in this repository.

| Variable                                 |                           Code default | Production template |
| ---------------------------------------- | -------------------------------------: | ------------------: |
| `CANVAS_DISCOVERY_CONCURRENCY`           |                                    `1` |                 `1` |
| `CANVAS_GLOBAL_FILE_CONCURRENCY`         |                                    `6` |                 `2` |
| `CANVAS_OCR_CONCURRENCY`                 |                                    `2` |                 `1` |
| `CANVAS_EMBED_CONCURRENCY`               |                                    `3` |                 `1` |
| `CANVAS_FILE_QUEUE_MAX_ATTEMPTS`         |                                    `3` |                 `3` |
| `CANVAS_FILE_TIMEOUT_MS`                 |      `600000` supervision warning |            `600000` |
| `CANVAS_MAX_FILE_BYTES`                  |                    `262144000` (250 MiB) |        `262144000` |
| `CANVAS_POLL_INTERVAL_MS`                |                                 `3000` |              `3000` |
| `TRASH_RETENTION_DAYS`                   |                                   `30` |                `30` |
| `RETENTION_CLEANUP_BATCH_SIZE`           |                                   `50` |                `50` |
| `IMPORT_CACHE_RETENTION_DAYS`            |                                    `7` |                 `7` |
| `MARKER_OCR_ENABLED`                     |                                `false` |             `false` |
| `MARKER_SERVERLESS_DISPATCH_ENABLED`     |                                `false` |             `false` |
| `MARKER_DISPATCH_CONSUMER_ENABLED`       |                                 `true` |              `true` |
| `MARKER_DISPATCH_CONCURRENCY`            |                                    `1` |                 `1` |
| `MARKER_COMPLETION_MAX_ATTEMPTS`         |                                    `3` |                 `3` |
| `MARKER_RESULT_GRACE_SECONDS`            |                                `43200` |              `1800` |
| `MARKER_SERVERLESS_URL_TTL_SECONDS`      |                                 `3600` |              `3600` |
| `QUEUE_PROVIDER`                         |                               `bullmq` |            `bullmq` |
| `REDIS_HOST`                             |                            `localhost` |       `oghma-redis` |
| `REDIS_PORT`                             |                                 `6379` |              `6379` |
| `CLOUDFLARE_QUEUE_VISIBILITY_TIMEOUT_MS` |                             `43200000` |          `43200000` |

Worker process settings, all optional:

| Variable | Code default | Effect |
| --- | ---: | --- |
| `QUEUE_PUBLISH_TIMEOUT_MS` | `10000` | Upper bound on one BullMQ publish; a Redis outage fails the caller instead of hanging it |
| `WORKER_SHUTDOWN_GRACE_MS` | `5000` | How long shutdown waits for consumers to finish; Docker's default stop timeout is 10 s |
| `WORKER_HEARTBEAT_FILE` | `<tmpdir>/<canvas queue>-worker-heartbeat.json` | Heartbeat path shared by the worker and the healthcheck |
| `WORKER_HEALTHCHECK_WAIT_MS` | `20000` | How long the healthcheck waits for a fresh heartbeat after a start |

Do not infer live production tuning from either default column. Check variable
presence and container configuration without printing secret values.

Jenkins preserves the private env-file value for the normal app and worker
containers. Retry-drain remains explicitly OCR-disabled so a deployment cannot
unexpectedly spend GPU budget while replaying generic extraction retries.
Enable Marker only through a reviewed development env file after the selected
provider's endpoint and round-trip checks pass.

Serverless extraction additionally requires `MARKER_SERVERLESS_PROVIDER`, that
provider's credential (for Vast, the dedicated restricted key described in
[Vast Marker](vast-marker.md)), and `STORAGE_PUBLIC_ENDPOINT`. Oghma
creates `app.marker_jobs` before enqueueing provider work. The isolated
dispatch consumer signs short-lived source/result URLs only when work starts;
full output returns to object storage, and only small completion metadata
re-enters the Canvas queue. The database poller recovers lost dispatch and
completion enqueues. An ambiguous provider response is observed through its
immutable result object until its signed upload URL expires
(`MARKER_SERVERLESS_URL_TTL_SECONDS` plus five minutes), capped by
`MARKER_RESULT_GRACE_SECONDS`; it is never automatically resubmitted as a
second paid conversion. Keep
`MARKER_PROCESS_ALL_PDFS=false` to retain the
text-layer-first path; enable it only for a controlled quality run. Vast
configuration and launch gates belong in the
[Vast Marker runbook](vast-marker.md) and
[RunPod Marker runbook](runpod-marker.md). Set exactly one provider per
deployment: `vast` or `runpod`. Both use the same durable state machine and
strict result-object contract; neither automatically repeats a paid dispatch.

Cloudflare queue mode additionally requires the account ID, all three queue
IDs, and a Queues API token named by `.env.example`. It still uses the
long-running Node worker; changing the queue provider does not move extraction
into a Cloudflare Worker.

Jenkins injects the Qdrant endpoint and per-environment collections documented
in the [homelab runtime guide](../../infra/HOMELAB.md). Keep collection naming
with deployment topology instead of duplicating it in this workload runbook.

## Browser uploads to object storage

Vault imports upload directly from the browser to the configured S3-compatible
endpoint before the app creates a worker job. The storage service must be
browser-reachable and allow the app origin to send `PUT`, `Content-Type`, and
`x-amz-meta-expected-size`.

The desired live R2 policy is tracked in
`scripts/cloudflare/r2-cors.json`. CORS is bucket-wide, so the shared
`oghma-notes` bucket includes both deployed origins. Jenkins must not apply or
reconcile this policy during normal app deployments.

Before changing the policy, confirm the Cloudflare identity and inspect the full
current configuration:

```bash
npx wrangler whoami
npx wrangler r2 bucket cors list oghma-notes
```

`cors set` replaces the bucket policy. Preserve any existing rules in the
tracked file before applying it, then use the non-interactive command only after
reviewing the complete diff:

```bash
npx wrangler r2 bucket cors set oghma-notes \
  --file scripts/cloudflare/r2-cors.json \
  --force
npx wrangler r2 bucket cors list oghma-notes
```

A successful command-line upload is not sufficient verification because it does
not enforce browser CORS. Finish with a small dev vault import and confirm the
browser upload and the job both complete.

## Deployment Verification

After the normal Jenkins deployment:

1. Confirm the app and worker containers are running.
2. Check the worker health command used by Jenkins:
   `npm run worker:healthcheck`. Run it with `docker exec` inside the worker
   container, not the app container. Besides PostgreSQL and the queue
   connection, it requires the worker's heartbeat file to be under 60 s old.
   It waits up to `WORKER_HEALTHCHECK_WAIT_MS` (20 s) for a freshly started
   worker. `WORKER_HEARTBEAT_FILE` overrides the file location.
3. Review recent worker logs for error counts. Since 2026-10-04 the logger
   keeps only a severity and a fixed category, so logs show that something
   failed but not what. Use the SQL below, job error columns, or Sentry once a
   DSN is configured ([monitoring](monitoring.md)).
4. Confirm recent migrations in `app.schema_migrations`.
5. Inspect job counts by status.
6. Run a small dev import before using a large course or vault.

Useful read-only checks on the homelab:

```bash
docker ps --filter name=oghma
docker logs oghma-dev-worker --tail 120
docker logs oghma-prod-worker --tail 120
```

Treat logs as potentially sensitive. Redact user identifiers, private object
paths, authenticated URLs, and tokens before sharing them outside the operator
group.

Useful SQL:

```sql
SELECT version, name, applied_at
  FROM app.schema_migrations
 ORDER BY applied_at DESC
 LIMIT 10;

SELECT status, COUNT(*)
  FROM app.canvas_import_jobs
 GROUP BY status
 ORDER BY status;

SELECT COALESCE(l.import_service_class, 'free') AS service_class,
       COUNT(*) FILTER (WHERE ci.status = 'pending' AND ci.dispatched_at IS NULL) AS waiting,
       COUNT(*) FILTER (WHERE ci.dispatched_at IS NOT NULL AND ci.status IN ('pending', 'downloading', 'processing', 'indexing')) AS active
  FROM app.canvas_imports ci
  JOIN app.login l ON l.user_id = ci.user_id
 GROUP BY 1
 ORDER BY 1;

SELECT status, COUNT(*)
  FROM app.canvas_imports
 WHERE status = 'pending_retry'
 GROUP BY status;
```

## Dev Smoke Test

- Connect a test Canvas account.
- Import one small course or file.
- Confirm the accepted job progresses beyond `queued`/`discovering`.
- Confirm the file becomes visible before indexing finishes where the two-phase
  path applies.
- Confirm extraction completes or reports an actionable failure.
- Confirm Qdrant receives searchable chunks before testing cited chat.
- Run a small vault export and verify that its completion/download flow works.
- Avoid large real-user imports as a routine deployment probe.

## Production Import QA

Use this to prove a real Canvas PDF goes all the way from Canvas to a cited
answer. New content imports are paused in production as of 2026-12-03. Continue
with search and cited chat on a PDF already owned by the QA account. A fresh
import requires the operator to resume imports with `CANVAS_CONTENT_IMPORT=on`
on both the app and worker. The import and chat steps write to the QA account.
See the [launch checklist](../product/launch-checklist.md#production-canvas-check).

1. In the app, connect Canvas and import one course with at least one digital
   PDF. Note the filename.
2. Follow the run in `/api/canvas/status`. In `app.canvas_imports`, use the
   QA user's job to find the file row. Expect `complete`. On failure, record
   the job and file statuses, attempt counts and timestamps. Classify the
   error before sharing details that may contain document or request data.
3. In `app.chunks`, count the rows whose `document_id` is the row's `note_id`.
   Zero chunks on a `complete` row means extraction produced no text.
4. In Qdrant, confirm the environment's collection (`QDRANT_COLLECTION`) is
   `green` and holds points for those chunk ids.
5. Search the app for a phrase from the PDF. It should return the note.
6. Ask chat a question only that PDF answers. The answer should cite the note.

If a step stalls, name the stage that stalled in the follow-up issue: Canvas
permission, storage, queue, OCR, embedding, Qdrant, search or chat.

Evidence on 2026-11-13 (prod, read-only): 1,801 `complete` Canvas import rows,
1,654 of them PDFs. 1,326 of those PDF notes have chunks (22,492 chunks). The
`oghma_prod_chunks` collection is `green` with 67,016 points against 48,238
chunk rows. The extra points are orphans from deleted notes. Retrieval joins
back to `app.chunks`, so they cost space but never surface. The error rows are
mostly Vast timeouts (13), Canvas 404s on removed courses, and statement
timeouts (7).

## Tuning

Change one limiter at a time. Observe worker memory, Redis/BullMQ health,
PostgreSQL load, Qdrant latency, extraction latency, provider rate limits, and
failed/retried jobs before increasing another value.

The tracked production template is intentionally more conservative than code
defaults. Document any deliberate live override in the private operations
runbook, not here.

For workload economics and GPU batching decisions, use
[the dated Canvas import cost study](../research/2026-06-14-canvas-import-costs.md).
Do not enable a managed document API as the steady-state path without
re-evaluating that model.

## Troubleshooting

### Worker does not pick up jobs

- Confirm the worker container and `npm run worker:healthcheck`.
- Confirm `QUEUE_PROVIDER`.
- For BullMQ, check the environment-specific prefixed queue and Redis
  connectivity.
- For Cloudflare Queues, check configured queue IDs, token permission, pull
  errors, and acknowledgement errors without printing the token.

### Jobs remain queued or discovering

- Check enqueue errors first.
- Check the worker's database recovery loop.
- Confirm environment prefixes match between app and worker.
- Look for a deployment where app and worker loaded different env files.

### Jobs remain indexing

- For direct mode, check extraction errors and `MARKER_API_URL` reachability.
- For serverless mode, run `npm run marker:serverless:status`, then inspect the
  provider endpoint, public object-storage hostname, and `pending_marker`
  records without logging URLs or tokens.
- Check `CANVAS_OCR_CONCURRENCY` and provider timeouts.
- Check embedding-provider responses and Qdrant connectivity.
- Confirm the note/job terminal-state guards are preventing duplicate work.

### Vault jobs conflict

Active vault import/export routes intentionally reject conflicting work unless
the caller explicitly chooses the supported replacement/cancellation path.
A failed, cancelled or expired import is safe to start again with the same ZIP:
`app.vault_import_entries` records what it published. Changing the ZIP makes it
a new archive. Importing a ZIP that already completed adds only new or changed files.
An import waits in `ready` until the user confirms its preview, and its upload is kept for 24 hours.
Folders merge by title.

When a worker dies, BullMQ redelivers its import within about two minutes and
the next worker resumes it. After a second death on the same job BullMQ gives up
and the job waits for the expiry below.

A job whose worker died is expired automatically by the vault status,
import-start and export routes: `processing` with no heartbeat for 30 minutes,
or `queued` for 2 hours. It becomes `failed`, or `cancelled` if a cancel was
pending. A cancel on a queued job takes effect immediately.

### Pending extraction retries

`npm run worker:retry-pending` (`scripts/process-pending-retry-local.ts`)
republishes due `pending_retry` rows through the normal recovery path and prints
import status counts. It never runs extraction itself or edits row status. Before
2026-10-16 it was a silent no-op that could also mark rows `complete` through an
override; both are gone.

### Migration or vector-store failure

Stop workload verification and use the homelab deployment guide. Do not edit
`app.schema_migrations` or rerun data migrations ad hoc from this runbook.

## Related Sources

- [Current homelab runtime](../../infra/HOMELAB.md), which names the live Jenkins pipelines
- `src/lib/queue.ts`
- `src/lib/canvas/worker-entry.ts`
- `src/lib/canvas/import-extraction.ts`
- `src/lib/canvas/import-embedding.ts`
- `scripts/worker-healthcheck.ts`
- [Vast Serverless Marker runbook](vast-marker.md)


## Canvas claim recovery rollout

Added 2026-09-15. This section describes the new code contract; live rollout has
not been verified. See the [reliability handover](../engineering/canvas-import-queue-reliability-handover.md)
for test and release gates.

Migration 067 adds ownership and retry state plus a unique active-Canvas-run
index. Before applying it, check for conflicting active runs with this read-only
query on the intended environment:

```sql
SELECT user_id, count(*) AS active_runs
FROM app.canvas_import_jobs
WHERE type = 'canvas' AND status IN ('queued', 'discovering', 'processing')
GROUP BY user_id
HAVING count(*) > 1;
```

Any results require review and an explicit choice of the retained run. Do not
silently cancel rows as part of schema installation.

Recovery defaults to observation. Until it is enabled, a worker killed during
download or discovery leaves rows in `downloading` or `discovering` and the job
shows "processing" indefinitely; extraction leases are reclaimed either way.
Turning it on is still an open decision (see the
[domain audit record](../history/2026-10-06-domain-audit.md)).

Deploy migration 067 and compatible API and worker binaries, verify all old
writers have stopped, and inspect the `canvas-expired-executions` lines (written
with `console.info`, so they carry a candidate count) or query expired claims
directly (`claim_expires_at < now()` on `app.canvas_imports` and
`app.canvas_import_jobs`). Set `CANVAS_CLAIM_RECOVERY=enabled` only after
the development release gates pass. Unset it to stop further reclamation.

Recovery renews no ownership on behalf of a dead worker. It clears the old
token and either schedules another bounded attempt or records a retryable
error. Active file/discovery leases last five minutes and renew every 30
seconds. Legacy active rows with no token receive a one-hour grace period.
The normal worker sweep determines detection latency after expiry.

An additive schema does not make an old binary safe after reclamation starts.
An old writer cannot enforce the new token checks. Keep compatible writers
through rollback, or drain active work and review an explicit rollback plan.
Provider OCR already in flight may still incur cost after Stop; publication
must nevertheless reject the stopped run.
