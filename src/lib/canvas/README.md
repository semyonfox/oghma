# Import and shared worker map

> Current code map, verified 2026-09-13. The worker task list was rechecked on 2026-11-27.

This directory contains Canvas integration and import processing.
[`worker-entry.ts`](worker-entry.ts) also starts the shared Node worker for
Canvas work, chat generations, note reindex, vault import and export, study
jobs, marketing cleanup, and retention tasks.

## Student coursework

[Coursework](../../app/coursework/page.tsx) reads active and completed student
courses directly from Canvas. The active overview covers the past fortnight,
the next 30 days and older missing work Canvas still accepts. Open a course
for its assignment groups, undated work, released marks and feedback.
These reads do not populate the tracker. Estimates use the shared
[grade calculator](../canvas-mcp/src/tools/gradebook.ts) and never write marks.
The single-assignment target rounds up to whole points. The remaining-work
target applies one percentage to all blank, ungraded items and rounds up to
one decimal place. Both keep any other what-if marks in place. If the visible
marks and rules cannot reproduce Canvas's total, only Canvas's total is shown.

The tracker and Coursework both call [submit-assignment.ts](submit-assignment.ts).
The review binds the student, assignment rules and current attempt. The server
rechecks them at confirmation and again after staging files. Only the Canvas
origin receives the token. A 60-second Redis claim for that student's assignment
and attempt prevents two tabs from sending concurrently. If the check fails,
use Canvas directly. A file upload alone does not count as a submission.

The server sends the final request once. A matching receipt updates an existing
tracker row. If confirmation is lost, check the attempt in Canvas before trying
again. Text and URL drafts stay in the local draft cache. Files must be
selected again after closing. Open Canvas for group work, quizzes, academic
integrity pledges and assignments that require LockDown Browser or an external tool.

The import pause disables hosted Canvas tools and material imports. The native
page still reads live student records. Revision notes link back to Canvas and
only quote feedback when imports are enabled and the student opts in.

## Entry points and ownership

- [`/api/canvas/import`](../../app/api/canvas/import/route.ts) starts and
  cancels Canvas imports. The other Canvas route entry points are beside it.
  [`/api/vault/import/start`](../../app/api/vault/import/start/route.ts) starts
  vault work. Vault export, status, cancellation, and deletion routes are in
  the same API directory.
- [`worker-entry.ts`](worker-entry.ts) starts queue consumers, recovery polls,
  periodic marketing cleanup, imported-file cache retention, and note lifecycle
  retention. It dispatches Canvas and vault messages through
  [`job-dispatch.ts`](job-dispatch.ts), and consumes chat work separately.
- [`import-worker.ts`](import-worker.ts) re-exports the Canvas discovery, file,
  extraction retry and Marker completion handlers that the worker dispatches. [`import-cache.ts`](import-cache.ts)
  and [`import-cache-retention.ts`](import-cache-retention.ts) own shared
  imported-file cache reuse and cleanup.
- [`../vault/import-worker.ts`](../vault/import-worker.ts) and
  [`../vault/export-worker.ts`](../vault/export-worker.ts) own streaming vault
  jobs. Their storage and relational writes have job and attachment contracts,
  so they are not interchangeable with ordinary note creation.

Some specialized import paths still make direct note and tree writes, including
Canvas extraction and folder creation, vault import, and vault tree building.
Do not assume every imported note uses `notes/storage/create-note.ts`.

## Assignment materials

Added 2026-09-21. [`/api/assignments/[id]/materials`](../../app/api/assignments/[id]/materials/route.ts)
lists Canvas attachments and same-course file links from assignment instructions.
Its POST queues an assignment-only import through `startCanvasRun`, preserving
`assignmentId` in the job's course selection. Discovery skips other assignments,
modules, and the course file inventory for this scope. It uses the normal file
processing, deduplication, and cancellation paths and never replaces an active
import. The assignment modal links completed imports to their notes. Files in
Trash must be restored; unsupported or restricted files open in Canvas.

## Tests and runbooks

- [`canvas-job-dispatch.test.ts`](../../__tests__/lib/canvas-job-dispatch.test.ts)
  covers message validation and routing. [`canvas-import-discovery-contract.test.ts`](../../__tests__/lib/canvas-import-discovery-contract.test.ts) and
  [`canvas-import-extraction.test.ts`](../../__tests__/lib/canvas-import-extraction.test.ts)
  cover Canvas import orchestration.
- Vault worker tests are in
  [`vault/import-worker-persistence.test.ts`](../../__tests__/lib/vault/import-worker-persistence.test.ts) and
  [`vault/export-worker.test.ts`](../../__tests__/lib/vault/export-worker.test.ts).
- [Import pipeline](../../../docs/engineering/import-pipeline.md) owns stages
  and tuning. [Import worker](../../../docs/operations/import-worker.md) owns
  runtime operation. [Testing and verification](../../../docs/engineering/testing.md)
  owns local and CI commands.
