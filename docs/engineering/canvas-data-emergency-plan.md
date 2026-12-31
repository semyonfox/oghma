# Canvas Data Emergency Plan

> **Status:** The import pause is implemented. Mode 0 describes current storage.
> Modes 1 to 3 are proposals.
>
> **Last reviewed:** 2026-12-31 against the code and deployment record
>
> Use this plan when asked to limit Canvas imports, processing or retention.

## First response

**Check the running app and worker before assuming imports are paused.**
The [13 November 2026 deployment record](https://github.com/semyonfox/oghma/blob/90792993fe93f818a0510fc0adc1f0f001d0342c/docs/operations/import-worker.md#production-import-qa)
shows `CANVAS_CONTENT_IMPORT=on` for both processes in production (Jenkins
build 180) and development (build 455). The [3 December QA update](https://github.com/semyonfox/oghma/pull/857)
described production as paused without recording a change to the deployed
setting. Neither entry establishes today's state.

1. Name the incident owner and decision authority. Record the trigger,
   deadline, affected groups, environments and data classes. Establish
   whether the request covers new imports, work in progress, live reads,
   AI use, existing copies or backups.
2. Ask the operator to check only whether the switch equals `on` in **each
   running app and worker**. Every other value, including unset, means paused
   ([content policy](../../src/lib/canvas/content-policy.ts), [#716](https://github.com/semyonfox/oghma/pull/716)).
   Record the time and result privately. For a [connected account](../../src/app/api/canvas/connect/route.ts),
   `contentImport` reports the app's state only. A missing field or a quiet
   queue cannot confirm a pause. Escalate unknown or mismatched states.
3. [P2](../principles.md#p2-keep-canvas-content-import-behind-its-switch-and-leave-who-gets-it-to-semyon)
   leaves access to Semyon. For an authorised pause, have the operator unset
   the switch for both processes through the [normal deployment](../../infra/HOMELAB.md#jenkins-deployment).
   Recheck both processes. Confirm that no new imports are starting and
   reconcile queued and running work using the table below.
4. If the request goes further, tell the incident owner what can still run
   and what remains stored. There is no switch for reduced retention.
   Preserve student work under [P1](../principles.md#p1-keep-anything-a-student-wrote-imported-or-reviewed-even-when-keeping-it-is-awkward).
   Never clear a vault, delete shared objects or remove database rows to pause imports.

## Ingestion pause

The switch applies to the whole deployment. It cannot pause just one course
or student. It leaves existing imports in place.

| While paused | What to check |
|---|---|
| New file imports | [Course estimates and imports](../../src/app/api/canvas/import/route.ts), [retries](../../src/app/api/canvas/retry/route.ts), assignment [material imports](../../src/app/api/assignments/[id]/materials/route.ts) and [PDF explanations](../../src/app/api/assignments/[id]/materials/[noteId]/explain/route.ts) are refused. Manual and automatic [file sync](../../src/app/api/canvas/sync/route.ts) return `queued: false`. |
| Queued work | The [worker](../../src/lib/canvas/worker-entry.ts) acknowledges Canvas discovery, download, extraction and extraction retry messages without running them. It skips the corresponding queue repairs. Check `app.canvas_import_jobs` and `app.canvas_imports` for work that can resume when imports are enabled again. |
| Work in progress | The pause does not cancel active work. [Marker jobs](../../src/lib/canvas/import-marker-complete.ts) in `app.marker_jobs` can still be dispatched and completed. Direct uploads, vault jobs, reindexing and routine cleanup continue. [Stop import](../../src/lib/canvas/cancel-import-jobs.ts) cancels an active run separately and leaves published notes in place. |
| Chat and study | [Chat requests](../../src/lib/chat/canvas-tooling.ts) get no Canvas tools. The [hosted Canvas MCP route](../../src/app/api/mcp/canvas/route.ts) refuses calls. [Study map outlines](../../src/lib/study-map/jobs.ts) skip the live syllabus and home page. Existing notes can still feed search, chat, quizzes and study maps. |
| Assignments | [Tracker sync](../../src/lib/canvas/sync-assignments.ts) still saves deadlines, status, released marks and feedback. It omits the brief on insert and leaves an existing brief unchanged on update. [Coursework](../../src/app/api/canvas/coursework/route.ts) still reads live data. [Revision notes](../../src/components/assignments/assignment-notes.tsx) link to Canvas without offering to copy feedback. |
| Live access | [Settings](../../src/components/settings/canvas-integration-settings.tsx) shows the pause and keeps the archive download. Students can still [open assignment files](../../src/lib/canvas/assignment-file.ts) and [submit work](../../src/lib/canvas/submit-assignment.ts). |

Before resuming, confirm Semyon's decision and review the backlog. Restore
only the approved state on both processes. Check that eligible work progresses
and reconcile stalled or failed jobs using the [worker runbook](../operations/import-worker.md).

### Who can restrict access in Canvas

Canvas documents no lecturer control in [course settings](https://developerdocs.instructure.com/services/canvas/resources/courses#method.courses.update_settings)
that disables API access just for that course. Lecturers can [restrict files](https://community.instructure.com/en/instructure/kb/articles/662852-how-do-i-set-usage-rights-and-user-access-for-a-file-or-folder).
[Tokens](https://community.instructure.com/en/instructure/kb/articles/662901-how-do-i-manage-api-access-tokens-in-my-user-account)
act with the user's permissions, subject to any [scopes](https://developerdocs.instructure.com/services/canvas/oauth2/file.developer_keys).
[Account admins](https://community.instructure.com/en/instructure/kb/articles/661580-how-do-i-set-details-for-an-account)
can restrict personal token creation. Check institution-specific controls
with its Canvas administrator. Neither API access nor the import setting
establishes permission to retain material or send it to an AI provider.

## Current data boundary

[Course import](../../src/lib/canvas/import-discovery.ts) discovers supported
files in modules, assignment attachments and the course file list. An
assignment-only import also follows eligible file links in that brief.
The [Canvas archive](../../src/app/api/canvas/download/route.ts) is separate.
It [streams a ZIP](../../src/lib/canvas/raw-export.ts) starting with `README.txt`
and uses `Cache-Control: no-store`. The server processes the files in memory
without saving that ZIP. [Vault exports](../../src/lib/vault/artifacts.ts)
create temporary objects in storage.

| Data | Where to account for it |
|---|---|
| [Originals](../../src/lib/canvas/import-file.ts) | Object storage holds shared PDFs keyed by SHA-256 and other files under user and course paths. `app.notes` and `app.attachments` hold user references. |
| [Extraction and search](import-pipeline.md#content-addressed-pdf-reuse) | PostgreSQL holds Markdown and text in `app.notes`, passages in `app.chunks` and reusable PDF results in `app.imported_file_cache` and `app.imported_file_cache_chunks`. Qdrant holds user and cache vectors. Marker images can have both note and cache copies in object storage. |
| [Connection](../../src/app/api/canvas/connect/route.ts) | Disconnect clears the stored token and domain in `app.login`. It leaves imported material in place. [Course status](../../src/lib/canvas/course-status.ts) is recorded separately. |
| [Tracker](../../src/lib/canvas/sync-assignments.ts) | Course import, manual sync and [study plan refresh](../../src/lib/canvas/worker-entry.ts) can update `app.assignments` and `app.assignment_feedback`. A successful full sync removes Canvas assignments no longer listed. Local progress normally survives updates unless Canvas marks work complete, missing or reassigned. |
| [Coursework and submissions](../../src/lib/canvas/submit-assignment.ts) | Briefs and attempts are read live. Text and link drafts stay on the device. Redis holds an attempt claim for up to 60 seconds. Staged files can remain in Canvas after a failed submission. A receipt can update an existing tracker row. [Accepted pledges](../../src/lib/canvas/pledge-records.ts) and their outcomes persist in `app.pledge_acceptances`. |
| Calendar and planner | [Study blocks](../../src/app/api/time-blocks/route.ts) live in `app.time_blocks`. Coursework reads the Canvas planner directly. Chat can read calendar, planner and to-do items through MCP when enabled. The [local planner route](../../src/app/api/planner/items/route.ts) reads `app.canvas_planner_items`, but the [sync function](../../src/lib/canvas/sync-planner-items.ts) has no application caller. |
| Chat and study material | Check saved [chat messages](../../src/lib/chat/session.ts), [pending actions](../../src/lib/chat/actions.ts), [assignment PDF explanations](../../database/migrations/103_assignment_file_explanations.sql), [study map caches](../../src/lib/study-map/cache.ts), revision notes, quizzes and annotations separately from originals. |

## What already gets deleted

- [Clear Vault](../../src/app/api/vault/route.ts) bypasses Trash but uses the
  same [permanent deletion path](../../src/lib/notes/storage/note-lifecycle.ts)
  as individual notes. It excludes shared PDFs and shared Marker assets.
  Private object and vector cleanup can remain queued for retry.
- The [daily cache collector](../../src/lib/canvas/import-cache-retention.ts)
  checks for references from notes, including Trash, and unfinished imports.
  After the last reference, `IMPORT_CACHE_RETENTION_DAYS` controls the normal
  grace period (default seven days). The collector checks again before
  removal and keeps a PDF while another cache version uses it.
- [Account deletion](../../src/app/api/auth/delete-account/route.ts) deactivates
  the account immediately. The worker's [daily purge](../../src/lib/auth/account-purge.ts)
  processes accounts deleted more than 30 days ago in bounded batches.
  Check for failed or pending cleanup separately. Neither a deleted login nor
  an expired cache proves that backups have expired.

## Emergency modes

Only Mode 0 exists today. The others would require a decision and new code.
Choose the least disruptive option that meets the agreed scope.

### Mode 0. Retain the current library

Keep originals and derived material under the existing lifecycle. Students
can still open, annotate and export retained PDFs after losing Canvas access.

### Mode 1. Keep derived study data and fetch originals live

Extract from temporary storage and clean up on every terminal path. Keep
source details, extracted notes, chunks, vectors, assignment metadata and
study blocks if permitted. Mark the original as remote-only.

Opening or exporting a file would require fresh authorisation and metadata
from Canvas. A previously returned download URL can expire. Loss of access
can prevent viewing, export and re-extraction. Annotations need the same
source version.

### Mode 2. Fetch material on demand

Keep course, file and assignment references and minimal planner metadata
until a student opens, processes or pins an item. Define what derived data
can remain and for how long. Search, background study generation and offline
use would be incomplete until files have been fetched and processed.

### Mode 3. Let students pin originals

Where retention is permitted, combine Mode 1 or 2 with an explicit choice
to keep an original. Show which files are remote-only before import and
beside each file. A pin cannot override a prohibition on keeping originals.

## Required implementation before activating a proposed mode

1. **One policy boundary.** Introduce a tested retention policy used by Canvas
   import, retry, Marker, note viewing, sharing, vault export, note deletion,
   vault deletion, and account erasure. Do not scatter unrelated environment
   checks through those paths.
2. **Complete source locators.** Store tenant, external file ID, version token,
   size and MIME type for each remote-only file. The current [source cache](../../src/lib/canvas/import-cache.ts)
   is populated for eligible PDFs and depends on version metadata. It cannot
   locate every original.
3. **Temporary Marker files.** Keep the source available until conversion
   finishes, fails, times out or is cancelled. Give temporary files an expiry
   and clean them up on each of those outcomes.
4. **Live fetch.** Authorise each request against the current user, obtain
   fresh Canvas metadata and stream without durable caching. The existing
   [assignment file reader](../../src/lib/canvas/assignment-file.ts) covers
   assignment files only. Verify a content hash before reusing annotations.
5. **Product states.** Distinguish retained, remote-only, temporarily
   unavailable, access lost and source changed. Explain what happens on
   disconnect. Never show a remote-only file as safely backed up.
6. **Export contract.** Define whether vault export omits unavailable
   originals, fails, or includes a manifest of missing remote files. Never
   silently produce an apparently complete archive.
7. **Version-aware sync.** [Discovery](../../src/lib/canvas/import-discovery.ts)
   skips a completed file for the same user and Canvas file ID. Detect a
   changed revision under that ID without overwriting student edits.
8. **Retention inventory.** Measure original objects, derived assets, cache
   generations, chunks, vectors, temporary vault archives, and backups
   separately. Deleting only PDFs does not mean Canvas-derived content has
   been deleted.
9. **Shared references.** Extend the existing checks to cover every new
   reference, including shares, pins, temporary objects and active jobs.
   Verify each student's access independently before reusing cached content.
10. **Account erasure.** Exercise the existing purge across the new states.
    Check database rows, vectors, objects, shared-cache eligibility, chat
    records and applicable backup expiry separately.

## Rollout and verification for a proposed mode

1. Stop after the [first response](#first-response) if the verified pause
   meets the request. Otherwise record the agreed scope and the changes
   students will see.
2. Count the affected references, objects and jobs. Keep identifiers,
   filenames, content, credentials and signed links out of logs and reports.
3. Build the changes above. Test with isolated fixtures covering a shared
   PDF, a non-PDF file, a Marker job, an annotation, a revoked token, a
   changed file, sharing, vault export, vault deletion and account erasure.
4. Verify that only permitted originals persist, including any authorised
   pins. Check live access, byte identity and cleanup after success, failure,
   retry, cancellation, timeout and worker restart. Verify that deleting
   one vault leaves the other student's shared file readable.
5. Verify search and citations against each student's own material. Check
   that local assignments and study blocks still work, the calendar
   distinguishes live reads from saved data and exports flag missing originals.
6. Release through `dev` then `main` for new imports first. Verify the
   deployed behaviour before considering existing data. Record the last
   reversible step and obtain separate approval for any cleanup.
7. For approved cleanup, build a resumable job with a dry run. Recheck
   references before each batch. Reconcile PostgreSQL, Qdrant, object storage,
   job state and backup retention. Record exceptions and owners.
8. Tell students and the affected institution what remains stored, what
   needs Canvas and what can fail.

Rolling back a new mode can restore the previous behaviour for future imports
only. Recovering a removed original requires continuing Canvas access to that
version or an authorised backup that still contains it.

## Decision guidance

For a capacity issue, measure the current storage split first. The
[June 2026 sample](../research/2026-06-14-canvas-import-costs.md#storage-cross-check)
was small and cannot establish today's costs. Check expired cache generations,
temporary archives and unreferenced assets before considering a change to
the student library.

If the constraint covers all Canvas-derived material, none of these modes
alone establishes compliance. Include the [full inventory](#current-data-boundary)
and backups in the review. The responsible organisation determines lawful
basis, purposes, retention periods, processor terms, notices and response
obligations with appropriate professional advice.
