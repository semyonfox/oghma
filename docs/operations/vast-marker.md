# Vast Serverless Marker Runbook

> Status: Live. Both sites send Marker work to Vast (checked 2026-12-31)
>
> Audience: OghmaNotes operators and import-pipeline maintainers
>
> Last verified: 2026-08-04 against current Oghma code, the 2026-07-24
> Marker++ corpus evidence, Vast SDK/CLI 1.5.0, and the linked Vast
> documentation. Failure classification rechecked against code on 2026-10-16,
> after the domain audit's Marker fixes landed on `dev` (#634).

The endpoint, its worker and the account credit cost real money. Commands in
the funding-time section are inert until an operator supplies a template hash
and runs them.

The application also supports RunPod through the same durable result-object
contract. This document owns the Vast profile only; select exactly one provider
per deployment and use the [RunPod Marker runbook](runpod-marker.md) for the
RunPod endpoint profile and telemetry.

## Decision

Use Vast Serverless for elastic GPU capacity, but do not make Vast the durable
queue or source of truth.

- PostgreSQL `app.marker_jobs` owns job identity, state, retry count, provider
  metadata, and recovery.
- The environment-prefixed `marker-dispatch` queue isolates long GPU waits from
  Canvas discovery, parsing, vault, and embedding work.
- Oghma object storage owns source PDFs and full Marker output.
- Vast routing owns only capacity selection, worker startup, and delivery to a
  temporary worker.
- The existing Canvas queue receives the small `marker-complete` or
  `marker-failed` continuation.

```mermaid
flowchart LR
    Import[Canvas or upload import] --> DB[(PostgreSQL marker_jobs)]
    DB --> Dispatch[marker-dispatch queue]
    Dispatch --> Node[Oghma Node worker]
    Node --> Router[Vast endpoint/router]
    Router --> GPU[Ephemeral Marker++ worker]
    Objects[(Oghma object storage)] --> GPU
    GPU --> Objects
    GPU --> Node
    Node --> Complete[marker-complete queue]
    Complete --> Index[Normalize, embed, and finish note]
```

This split is deliberate. Vast describes its Serverless endpoint as the router
over workergroups and workers, while its SDK handles routing, polling, retries,
and worker lifecycle. Oghma implements the current REST envelope directly
because the application worker is Node, a use case Vast explicitly supports
through its REST API. See [Serverless architecture](https://docs.vast.ai/guides/serverless/architecture),
[SDK overview](https://docs.vast.ai/guides/serverless/sdk-overview), and
[REST introduction](https://docs.vast.ai/api-reference/introduction).

Vast instance storage is not durable: container storage disappears with the
instance, and a Vast volume is tied to a physical host. That is why signed
object URLs carry data in and out and why completion is accepted only after
Oghma can see the result object. See [Vast storage types](https://docs.vast.ai/guides/instances/storage/types).

The canonical provider-price model, dated marketplace snapshot, identical-card
RunPod comparison, storage/network economics, and funded-test cost terminal
condition live in Marker++'s
[dated Vast cost decision](https://github.com/semyonfox/marker-plus-plus/blob/main/docs/benchmarks/2026-07-27-vast-serverless-cost.md).
Keep volatile prices there rather than copying them into this operational
runbook.

## Implemented contract

| Concern | Owner and implementation |
|---|---|
| Durable job | `app.marker_jobs`, extended by migrations `057_marker_provider_dispatch.sql` and `058_marker_dispatch_guards.sql` |
| Dispatch transport | `marker-dispatch` through `src/lib/queue.ts` |
| Provider switch | `src/lib/marker/providers.ts` |
| Vast routing client | `src/lib/marker/vast.ts` |
| GPU route | `POST /marker/job` in `infra/vast-marker/` |
| Large payloads | Signed GET/PUT URLs; never the queue or callback body |
| Completion | `marker-complete` carries only the durable job UUID; PostgreSQL supplies the rest of the identity |
| Result contract | Versioned, size-bounded JSON bound to the callback UUID and result object key before any note/asset/chunk write |
| Recovery | Worker DB poll re-enqueues stale dispatch, completion, and failure continuations |
| Operator view | `npm run marker:serverless:status` |
| Emergency pause | `MARKER_SERVERLESS_DISPATCH_ENABLED=false` |
| Image selection | `MARKER_IMAGE_SELECTION_POLICY` on the GPU backend: `course` (default), `semantic` or `all`. Surya 2.5 labels lecture diagrams as Picture, so `semantic` keeps only captioned images on Marker++ 2.2. `course` keeps unique visuals and skips small and repeated furniture. It was measured on the lecture benchmark before becoming the default (#478) |

The result object key is generated once and is immutable. Oghma makes at most
one application-originated routed-worker request for a durable job. A lost or
ambiguous response moves the row to `awaiting_result`, where it probes that
object for `VAST_MARKER_WORKER_TIMEOUT_MS`, or until five minutes after its signed
result URL expires if that comes first, instead of automatically spending on
another GPU call. Definitive rejections skip that wait and go straight to
`failure_queued`: missing config, a signing failure, the route refusing or
timing out before any worker call, or a worker that reports `success: false`.
Anything after a worker call may have started stays ambiguous. The backend
accepts markdown output only. This constrains Oghma's behavior; it is not a claim that a
provider can prove exactly-once billing or execution across its own boundary.
The worker's conditional `If-None-Match: *` result PUT must be smoke-tested
against the selected object store before launch. The Vast payload uses an opaque callback ID and result key plus a generic
`document.pdf` filename; it does not send Oghma user IDs, note IDs, or the
original user-controlled filename as separate fields.

The worker writes a strict v1 object envelope:

```json
{
  "schema_version": 1,
  "request_id": "<marker callback UUID>",
  "result_key": "marker-results/<marker callback UUID>.json",
  "success": true,
  "format": "markdown",
  "output": "...",
  "page_range": null,
  "images": {},
  "metadata": null
}
```

Oghma rejects a missing/mismatched envelope, non-Markdown output, empty
normalized Markdown, invalid page range, unsafe image name/base64/magic bytes,
or output beyond its bounded limits. The standard result-object cap is 128 MiB;
the backend and application must use the same `MARKER_MAX_RESULT_BYTES` value.

Vast SDK 1.5.0 enables DEBUG logging in PyWorker and its backend-forwarding
logger includes the full payload at that level. The tracked `worker.py`
explicitly raises that one logger to INFO so signed source/result URLs are not
written to worker logs. Re-audit this suppression whenever the Vast SDK pin
changes.

Each durable dispatch makes one Vast worker call. If no worker is ready before
`VAST_MARKER_TOTAL_TIMEOUT_MS` runs out, the job is dispatched once more with
new signed URLs, then fails. Router polling may repeat
while Vast finds capacity, but it does not resend the document payload to a
worker. Completion and failure continuation delivery is safely retried through
PostgreSQL and the queue; a missing/ambiguous GPU response is observed through
the immutable result object rather than redispatched.

Job states are operational state, not a public API:

| State | Meaning |
|---|---|
| `dispatch_queued` | Durable row exists and dispatch was enqueued |
| `dispatching` | Node worker is routing or awaiting a provider result |
| `awaiting_result` | A worker outcome was ambiguous; observe the immutable output object, never pay for a second automatic call. Definitive rejections skip this state |
| `completion_queued` | A result object exists and an indexing continuation is queued |
| `completing` | One database-claimed consumer is validating/indexing the result |
| `completion_retry` | A valid result needs another indexing attempt |
| `completed` | Note, asset, chunk, and vector writes plus final job statuses succeeded |
| `invalid_result` | Stored object failed the v1 envelope or safety contract |
| `dispatch_retry` | Legacy state, upgraded into `awaiting_result` on observation |
| `dispatch_paused` | Operator paused provider dispatch without discarding work |
| `enqueue_failed` | Initial dispatch queue publish failed; DB recovery will retry publication only |
| `failure_queued` | A terminal Marker failure needs its Canvas continuation published |
| `recovering` | The DB poller claimed stale work and is republishing it |
| `failed` | A terminal provider or completion failure was reflected to the import |

## Initial Vast topology

Start with one endpoint and one workergroup. Vast also recommends one
workergroup for most deployments. Do not introduce a second GPU family until
the first has corpus evidence and a clear availability or cost reason.
The initial plan restricts the workergroup to RTX 4090 rather than treating
every 24 GB GPU as binary-compatible and performance-equivalent. Add a
different measured family as a separate reviewed workergroup/profile; do not
silently widen the search query. The initial offer filter also requires a
verified host with at least 0.98 reliability, CUDA 12.9 support, 16 effective
CPU cores, 64 GB system RAM, Vast-reported `disk_bw>=500`,
`inet_down>=200`, and `inet_up>=100`, and bandwidth prices capped at
`$0.005/GB` in each direction. The query prices the template's full 80 GB
allocation and caps total recruited-worker cost at `$0.45/hour`. CPU is
explicit because the corpus evidence says the next bottleneck investigation
is the host run queue, not VRAM alone. If no offer passes, leave the work in
Oghma's durable queue and review the constraint deliberately; do not silently
remove the price cap.

The checked plan is `infra/vast-marker/serverless-plan.json`:

| Parameter | Initial value | Reason |
|---|---:|---|
| `min_load` | 0 | no paid hot floor |
| `min_cold_load` | 0 | no cold capacity floor |
| `cold_workers` | 0 | required for true scale-to-zero; the CLI otherwise keeps 5 cold workers |
| `cold_mult` | 1 | match total capacity to active load without retaining extra idle capacity |
| `inactivity_timeout` | 300 s | release an idle worker after a short warm window |
| `max_workers` | 1 | cost and correctness gate for first launch |
| `target_util` | 0.85 | leave headroom while admission is calibrated |
| `max_queue_time` | 120 s | Vast routing is not the durable backlog |
| `target_queue_time` | 30 s | prompt scale signal without hiding work for long |
| signed URL TTL | 3,600 s | URLs are minted at dispatch and outlive the bounded worker request without remaining valid all day |

These values are explicit because Vast defaults are intentionally more
capacity-oriented than Oghma's scale-to-zero goal. Vast documents the
parameters and the exact zero-scale conditions in
[Serverless parameters](https://docs.vast.ai/guides/serverless/serverless-parameters)
and [managing scale](https://docs.vast.ai/guides/serverless/managing-scale).

Keep one worker replica at launch. `MARKER_DISPATCH_CONCURRENCY=1` allows one
request at a time per dispatch consumer, so more replicas multiply that limit.
Remaining work stays visible in Oghma's queue and database.

You can't turn off the consumer alone on extra replicas. With
`MARKER_DISPATCH_CONSUMER_ENABLED=false`, the
[health check](../../scripts/worker-healthcheck.ts) only
[passes](../../src/lib/marker/worker-config.ts) if
`MARKER_SERVERLESS_DISPATCH_ENABLED` and `MARKER_OCR_ENABLED` are also `false`.
That replica then never sends the files it imports to serverless OCR.

Increase Vast `max_workers` and repeat the failure/cost gate before raising the
dispatch limit, or the extra requests only create a second hidden backlog.

## Worker capacity profiles

The tracked image uses one shared Surya vLLM server and a Marker process pool.
The PyWorker allows parallel forwarding, while the backend's single admission
semaphore defines real document concurrency.

| Profile | Marker processes | Admitted documents | Use |
|---|---:|---:|---|
| `portable-24gb` | 4 | 3 | conservative 24 GB starting pool |
| `pro6000-cu13` | 12 | 10 | measured PRO 6000 throughput/value knee |

The PRO 6000 `c12` result regressed against `c10`; do not set admission to 12
merely because twelve API processes exist. The worker records GPU utilisation,
load averages, and runnable-process peaks because the next tuning question is
CPU/run-queue pressure, not VRAM occupancy alone.

Vast requires a benchmark on exactly one PyWorker handler. The image supplies
a small deterministic readiness benchmark with the same concurrency as the
selected profile. Its workload is calculated from the real generated file
size, not an invented production size. It proves that a worker can load and
serve; it does not replace the 15-document private corpus or the Marker++ cost
report, and its synthetic throughput must not be used as a production capacity
claim. Vast's current custom-worker contract is documented in
[Creating new PyWorkers](https://docs.vast.ai/guides/serverless/creating-new-pyworkers).

The image pins Vast's official
[`start_server.sh`](https://github.com/vast-ai/pyworker/blob/2e6e8a74a17c59595651f6919076147aed17bc23/start_server.sh)
at commit `2e6e8a74a17c59595651f6919076147aed17bc23` and verifies SHA-256
`cbfcf961b5cd953c6170d4574710273c85cca89532eaa5159e729b07c2432397`
during the image build. That script handles Vast certificate generation,
worker registration, metrics, and `worker.py`. The image supplies an existing
venv and `/app/worker.py`, so the pinned script takes its
existing-environment path: it does not clone a mutable `PYWORKER_REPO` or
install packages at cold start. Do not set `PYWORKER_REPO` on this template.
The local supervisor writes exact, prefix-matched readiness/failure events and
exits the worker if either vLLM or the Marker API dies.

Hosted vision remains disabled by default and hard-capped at one conversion in
the backend. Do not raise it until provider routing, admission, timeouts, and
failure behaviour have been revalidated.

## Offline preparation

These checks do not contact Vast:

```bash
npm run marker:vast:plan
npm run test -- --run src/__tests__/lib/vast-serverless.test.ts
python3 -m py_compile \
  infra/vast-marker/backend.py \
  infra/vast-marker/worker.py \
  infra/vast-marker/generate_benchmark_pdf.py
bash -n \
  infra/vast-marker/start-backend.sh \
  infra/vast-marker/vast-onstart.sh \
  scripts/build-vast-marker-image.sh
```

The image build is also account-independent, but it is intentionally not part
of ordinary Jenkins deployment:

```bash
VAST_MARKER_IMAGE=registry.example/oghma-marker:2026-07-25-cu129 \
MARKER_CUDA_VARIANT=cu129 \
MARKER_GPU_FAMILY=nonblackwell \
bash scripts/build-vast-marker-image.sh
```

Push only a unique, never-overwritten tag, record and scan its registry digest,
and use that tag in the Vast template. Vast's current template field is
documented as `repository/image:tag`, so the recorded digest is the
verification/rollback identity rather than the template field. The build uses
the [shared worker Dockerfile](../../infra/marker-worker/README.md).

## Funding-time provisioning

Provisioning begins only after the operator has deliberately added a small
one-time prepaid credit balance, configured a low-balance notification, and
reviewed the account's saved-card and autobilling settings. Vast's current
documentation does not describe a hard user-configurable spending ceiling, and
a saved card may be charged to cover a negative balance. Treat the small
balance as a warning boundary, not a guaranteed cap. Workers accrue compute,
storage, and bandwidth charges according to state; stopping an endpoint can
leave inactive-worker storage charges, while destroying it stops billing. See
[Vast billing](https://docs.vast.ai/guides/reference/billing) and
[Serverless pricing](https://docs.vast.ai/guides/serverless/pricing).

1. Build, scan, and push the appropriate immutable image.
2. Render the private template command with the unique registry tag and the
   object-storage hostname (no scheme or path):

   ```bash
   npm run marker:vast:plan -- \
     --image registry.example/oghma-marker:d31ecd22-cu129-20260725 \
     --object-host objects.example
   ```

3. Create one private Vast template from the rendered command. Keep the
   tracked 80 GB ephemeral worker disk and portable profile. Do not create or
   link a Vast volume. Select **docker ENTRYPOINT**
   (`runtype=args`) and leave entrypoint arguments blank; the image entrypoint
   runs `/app/vast-onstart.sh`. Do not add SSH/Jupyter, an On-start command, or
   `PYWORKER_REPO` to the production template. Vast documents that this launch
   mode runs the image as built; SSH/Jupyter modes replace its entrypoint. See
   [Template settings](https://docs.vast.ai/guides/templates/template-settings).
   The worker template needs no Oghma database, object-storage, or Vast account
   credential; requests carry scoped signed URLs. If the image registry is
   private, configure registry authentication in Vast's private registry
   settings, never in this repository or the rendered command.
4. Obtain the template hash without copying registry credentials into this
   repository.
5. Render the exact plan:

   ```bash
   npm run marker:vast:plan -- --template-hash <VAST_TEMPLATE_HASH>
   ```

6. Review the output. The rendered template, endpoint, and workergroup commands
   change Vast account state, and workers created by the workergroup can incur
   spend; run them manually only at this gate. The create APIs are
   documented at [create endpoint](https://docs.vast.ai/api-reference/serverless/create-endpoint)
   and [create workergroup](https://docs.vast.ai/api-reference/serverless/create-workergroup).
   `test_workers=1` deliberately starts one paid worker to benchmark the new
   group; it is the first paid smoke test, not a no-cost configuration step.
7. Read the created endpoint and workergroup back. Confirm every scaling value
   and the complete offer query, including 80 GB allocation, disk/network
   minima, both bandwidth-price caps, and the total hourly ceiling. Do not
   assume omitted defaults.
8. Create a dedicated Vast API key on the Keys page with only the serverless
   permissions the router needs, and store it as `VAST_MARKER_ENDPOINT_API_KEY`.
   Do not put the broad Vast account-management key in Oghma. The router
   accepts any account API key as `api_key` or a Bearer token. Avoid the
   `api_key` that `endptjobs` reports for the endpoint: it changed several
   times between 2026-10-07 and 2026-11-25, and each change stopped every
   Marker job. Oghma sends this key to the rented
   worker host with each request, so its permission list is the only limit on
   what a compromised host could do with it.

For a one-off diagnostic template, SSH mode is acceptable only if its On-start
script is `exec /app/vast-onstart.sh`; Vast replaces the image entrypoint in
that mode. Keep that template separate from the production workergroup.

Direct Vast workers use Vast's TLS root. `Dockerfile.worker` includes the
public certificate fetched from Vast's documented certificate URL and sets
`NODE_EXTRA_CA_CERTS` before Node starts. The pinned certificate currently has
SHA-256
`5960778b0ce081b391ca640a392259a2d9b3f87625d8d94c8cac04b1277a2afa`
and certificate fingerprint
`A1:A7:8F:9E:1A:80:6C:74:DA:D0:8B:8F:01:F5:F0:8C:73:9F:B7:0A:5B:FB:B5:2D:28:92:37:51:C2:23:45:1D`.
Re-fetch and verify it when the Vast SDK/platform certificate changes; never
disable TLS verification. Local non-container workers must set
`NODE_EXTRA_CA_CERTS` to this tracked file before Node process startup.

## Application configuration

Keep the launch gate closed while credentials and the endpoint are prepared:

```dotenv
MARKER_OCR_ENABLED=false
MARKER_SERVERLESS_PROVIDER=vast
MARKER_SERVERLESS_DISPATCH_ENABLED=true
MARKER_DISPATCH_CONSUMER_ENABLED=true
VAST_MARKER_ENDPOINT_NAME=oghma-marker
VAST_MARKER_ENDPOINT_API_KEY=<dedicated-restricted-key>
STORAGE_PUBLIC_ENDPOINT=https://objects.example
MARKER_PROCESS_ALL_PDFS=false
MARKER_DISPATCH_CONCURRENCY=1
MARKER_COMPLETION_MAX_ATTEMPTS=3
MARKER_RESULT_GRACE_SECONDS=1800
MARKER_MAX_RESULT_BYTES=134217728
```

The tracked templates keep both Marker switches false. A live environment can
enable the intentional development gate only after the endpoint, public object
host policy, and queue configuration have passed the validation sequence below.

Use this activation sequence:

Before the guard migration, run this read-only preflight. It must return no
rows; resolve any historical duplicate deliberately rather than letting index
creation fail halfway through a deployment:

```sql
SELECT note_id, COUNT(*)
  FROM app.marker_jobs
 WHERE status NOT IN ('completed', 'failed', 'invalid_result', 'cancelled')
 GROUP BY note_id
HAVING COUNT(*) > 1;

SELECT result_key, COUNT(*)
  FROM app.marker_jobs
 GROUP BY result_key
HAVING COUNT(*) > 1;
```

1. apply migrations `057_marker_provider_dispatch.sql` and `058_marker_dispatch_guards.sql`, then deploy with OCR still disabled;
2. confirm app and worker share the same queue prefix and configuration;
3. use a non-private fixture to verify the actual object store accepts the signed conditional result PUT and rejects a second identical `If-None-Match: *` PUT with a precondition failure;
4. set dispatch concurrency to 1 and enable Marker only in development;
5. submit one small non-private PDF;
6. test a cold start, a warm request, a worker failure, a provider timeout, and
   a completion-enqueue failure; confirm that a worker transport timeout stays in `awaiting_result` and is not automatically redispatched (a route-phase timeout before any worker call is dispatched once more, then fails);
7. verify the result object, note output, embeddings, terminal database state, and duplicate queue delivery;
8. before any private PDF leaves Oghma, approve the data-processing terms,
   eligible regions and host policy, then apply and read back the matching
   workergroup location constraints; if that review has not passed, use only
   redistributable/public fixtures;
9. keep dispatch concurrency at one for the private comparison corpus; any
   increase is a separately reviewed capacity/cost change after that privacy
   gate passes;
10. only then consider production or `max_workers > 1`.

Do not set `MARKER_PROCESS_ALL_PDFS=true` during the infrastructure smoke test.
That is a separate quality/cost rollout.

## Monitoring

The primary view is Oghma's durable state:

```bash
npm run marker:serverless:status
```

This reports aggregate provider/status counts, the age of outstanding work,
maximum attempts, and recent redacted errors. It does not print filenames,
user IDs, object keys, signed URLs, or credentials.

Also monitor:

- BullMQ/Cloudflare `marker-dispatch` depth and oldest age;
- `awaiting_result`, `enqueue_failed`, `completion_retry`, `failure_queued`, and `invalid_result` counts;
- p50/p95 queue wait, worker latency, and end-to-end latency from
  `provider_metrics`;
- Vast active workers and measured performance;
- result-object existence and completion-to-indexing delay;
- GPU utilisation, load average, and runnable-process peaks from result
  telemetry;
- cost per 1,000 successful documents, computed from provider billing and
  Oghma completions rather than request count.

Alert first on oldest-job age and failure rate. Queue depth alone is normal
during a burst. A useful initial page is: an outstanding job older than 30
minutes, any `enqueue_failed` older than two recovery polls, or more than 5%
terminal failures over a 15-minute window.

Reading the errors:

- `Vast route refused: endpoint ... not found or unauthorized` means
  `VAST_MARKER_ENDPOINT_API_KEY` was revoked or lacks the serverless permission,
  or `VAST_MARKER_ENDPOINT_NAME` names the wrong endpoint. The
  router answers this with HTTP 200, so it fails at once instead of polling.
  Put a current key in the Jenkins env files and recreate the Oghma app and
  worker containers so they read it (step 8 explains why a dedicated API key
  beats the endpoint's own).
- `timed out after ...ms, last router state: ...` means the router kept
  answering without a worker. The state is Vast's own text, usually the worker
  counts while a cold worker loads, which takes about 10 minutes on a fresh host.
  `loading workers: 1` for the whole window means the pull stalled or the
  backend is crash-looping. `loading workers: 0` with a worker counted means it
  is stopped on a GPU someone else rented. See the image record below.
- `Vast worker transport failed` is ambiguous. The worker may still upload the
  result, and the result observation path will complete the job. The worker
  call has no undici headers or body timeout, so this no longer fires on long
  scanned papers, only on real connection loss or `VAST_MARKER_WORKER_TIMEOUT_MS`.

## Pause, recovery, and rollback

For an application-side cost stop:

```dotenv
MARKER_SERVERLESS_DISPATCH_ENABLED=false
MARKER_OCR_ENABLED=false
```

The first setting moves claimed work to `dispatch_paused`; the second prevents
new imports from choosing serverless Marker. Existing durable rows are not
deleted. Re-enable dispatch to let the recovery poller resume them.

If provider spend must stop immediately, suspend the Vast endpoint in addition
to the application flags, then read back its state. Do not delete the endpoint
or workergroup during diagnosis.

The provider client has bounded route polling and a single worker-call timeout.
When the response is lost, the durable row enters `awaiting_result`; recovery
observes the stable result object and fails the job after another
`VAST_MARKER_WORKER_TIMEOUT_MS` if it never appears. An upload's result that
lands later, while its upload URL is valid, is still used unless the student
has pressed Try again. A stale `dispatching` row is moved to observation
after 30 minutes. `completion_queued`, `completion_retry`, and failed enqueue
rows are re-enqueued until validation/indexing reaches a terminal state; the
database claim prevents two completion consumers from writing the same result
at once.

Never repair this flow by editing `app.marker_jobs` manually. Fix the provider,
queue, storage, or configuration fault and let the recovery path run.

### Image record

Workergroup 54215 on endpoint 39931 (`oghma-marker`) pulls the image named by
its template. It replaced workergroup 49902 on 2026-11-07. Each image gets a new template, so rollback is pointing the
workergroup back at the previous template hash.

| Date | Template | Image tag | Registry digest | Marker++ |
|---|---|---|---|---|
| 2026-11-18 | 807755, hash `ab85cba18a887ec637fb72ba70f3aecd` | `vast-d28268cf-cu129-eager-20261118` | `sha256:c20f3ec15f583e006835b913084e4d87480c89fc0f4e7985952fa2af3ad32352` | `d28268c` |
| 2026-11-22 | 811995, hash `ba4b8d9cc5e9c8488da981291602ff2c` | `vast-d9ee6167-cu129-stockpins-20261121` | `sha256:c114c6bc0a2009a50caca36b753e6b1f26db00d9b39d5a30e1dc067b577c4e99` | `d9ee616` |
| 2026-11-22 | 813009, hash `c38281b29c9e419e4cae463d388cf46a` | `vast-d9ee6167-cu129-torchsampler-20261122` | `sha256:719dbf257e26b61d66d90643bd4d7fe31570212f8c4dc9fdcabfb6a1dcb24537` | `d9ee616` |

The 2026-11-18 image is Marker++ `main` with the course image policy
(marker-plus-plus#37). Its template adds `MARKER_IMAGE_SELECTION_POLICY=course`
to the previous template's env and changes nothing else.

The torchsampler image is live on a 40 GB disk. The 2026-11-18 image is the
rollback and needs `--disk 80` with `disk_space>=80`. All three are built from
the tracked Dockerfile with `MARKER_GPU_FAMILY=nonblackwell`. The stockpins
image must not be used.

The stockpins image pins its vLLM env to the stock `vllm/vllm-openai:v0.25.1`
versions in `constraints-vllm.txt`. An earlier build with transformers 5.23,
tokenizers 0.23 and huggingface-hub 2.4 failed vLLM startup profiling with
`Failed to apply Qwen3VLProcessor` on the GPU, which a CPU run did not catch.
On a 3090 the stockpins image then crash-looped at warmup with `Could not find
nvcc and default cuda_home='/usr/local/cuda' doesn't exist`. vLLM 0.25 samples
with FlashInfer by default, FlashInfer has no prebuilt sampling kernel below
Blackwell, and its JIT build needs the CUDA toolkit the image does not ship.
The Vast router only showed a worker stuck in loading. The torchsampler image
sets `VLLM_USE_FLASHINFER_SAMPLER=0` and is otherwise the same build. The
stripped `flashinfer_cubin` files are Blackwell only (sm100, sm103), so keeping
them does not help. To see vLLM's own error, rent one plain instance on the
image with `--entrypoint bash` and run the `vllm serve` line from
`start-backend.sh` in the foreground. The serverless entrypoint sends vLLM's
output to a file inside the worker.

Switch the workergroup with the full live offer query. If the CLI command
below fails with `template search_query must be a dict, got str`, as it did on
2026-11-18, switch through `PUT /api/v0/workergroups/54215/` instead and send
the workergroup's current `search_query` object back unchanged. When creating
a template over REST, send `extra_filters` as an object, not a string, or the
same error appears. The current vastai CLI
sends `verified=True rentable=True rented=False` when `--search_params` is
omitted, which replaces the RTX 3090 filter and price cap:

```bash
vastai update workergroup 54215 --endpoint_id 39931 \
  --template_hash <TEMPLATE_HASH> --gpu_ram 24 --launch_args '--disk 40' -n \
  --search_params "verified=true rentable=true rented=false reliability>=0.98 cpu_arch=amd64 cpu_cores_effective>=8 cpu_ram>=32 num_gpus=1 gpu_name=RTX_3090 gpu_ram>=24 cuda_max_good>=12.9 disk_bw>=500 disk_space>=40 allocated_storage=40 inet_down>=500 inet_up>=100 inet_down_cost<=0.005 inet_up_cost<=0.005 storage_cost<=0.4 dph_total<=0.3"
```

Known Vast behaviour from the 2026-11-06 switch:

- A template change makes the autoscaler update a stopped worker in place. The
  old worker hung on the image pull and Vast timed it out twice after about 16
  minutes each, so destroy the stopped worker instead of waiting.
- With no worker left, the autoscaler made one create attempt, lost the offer
  to another renter and did not retry. Router polls carry `new_load: 0`, so a
  waiting job does not trigger another attempt.
- The account credit was below $10 at the time. Vast refuses to create a
  workergroup under that (the CLI shows a bare 403, the console says
  "insufficient credit"), and the stalled retries may have had the same cause.
  Check the balance first when workers stop appearing.
- The fix on 2026-11-07 was to top up, create workergroup 54215 with the same
  template and query, delete 49902 (its failed create held the endpoint's only
  slot), and set the endpoint to `cold_workers 1`. Vast created a worker
  straight away. It took 39 minutes to load the image the first time.

Known Vast behaviour from 2026-11-22:

- A stopped worker whose GPU is rented by someone else turns `unavail` in
  `vastai get endpt-workers 39931`. The engine still counts it and did not
  replace it within 18 minutes, so the next job hit the 20 minute timeout. The
  `oghma-vast-watchdog` user timer on `server` (in
  `server-stacks/oghma/vast-watchdog`) destroys `unavail` workers every
  2 minutes so the next request recruits a fresh host.
- Fresh hosts pulled the 8 GB image in 4 to 7 minutes, but 2 of 6 hosts sat in
  loading with no progress until Vast gave up after about 41 minutes. Destroy a
  worker that shows no pull progress for 15 minutes.

## Research boundary

Vast's Deployments feature is currently documented as beta, so this design
uses the established endpoint/workergroup/PyWorker path rather than making a
beta remote-function abstraction the production boundary. Re-evaluate that
decision only after Deployments is stable and offers a concrete operational
advantage. See [Vast Deployments](https://docs.vast.ai/guides/serverless/deployments).
