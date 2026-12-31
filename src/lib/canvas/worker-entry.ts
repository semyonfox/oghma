/**
 * Canvas Worker Entry Point
 *
 * Queue consumers plus DB recovery polls for lost publications and stale
 * claims. New extraction retries share the Canvas import queue; the dedicated
 * retry consumer remains active to drain compatible messages already there.
 *
 * Nothing starts until the database answers. Consumers start before any
 * maintenance so a long retention pass never delays job consumption after a
 * deploy. Every periodic task is non-overlapping and contained, so one failing
 * poll cannot crash the process and take in-flight jobs with it.
 *
 * Run: npx tsx src/lib/canvas/worker-entry.ts
 */
import { flush } from "@sentry/core";
import { monitorOperation } from "../monitoring/operations";
import logger from "../logger";
import sql from "../../database/pgsql";
import {
  closeQueues,
  enqueueCanvasDiscoverJob,
  enqueueRecoveredChatGeneration,
  getQueueProvider,
} from "../queue.ts";
import { dispatchMarkerJob } from "../marker/dispatch";
import { recoverMarkerDispatchJobs } from "../marker/recovery";
import { markerDispatchConsumerEnabled } from "../marker/worker-config";
import { actionExpired } from "../chat/actions";
import { processChatGeneration } from "../chat/generate-background";
import {
  pruneChatGenerationPayloads,
  recoverStaleChatGenerations,
} from "../chat/generation-store";
import { processVaultImport } from "../vault/import-worker";
import { recoverNoteReindexes, reindexNote } from "../rag/note-reindex";
import { cleanupVaultArtifacts } from "../vault/artifacts";
import { processVaultExport } from "../vault/export-worker";
import { cleanupMarketingData } from "../marketing/retention";
import { purgeDeletedAccounts } from "../auth/account-purge";
import { processNextStudyJob, reconcileStudyMaps } from "../study-map/jobs";
import {
  processPendingNoteDeletionCleanup,
  purgeExpiredTrash,
  reconcileTrashedVectorVisibility,
} from "../notes/storage/note-lifecycle";
import { syncAssignments } from "../planner/sync";
import { replan } from "../planner/store";
import { startQueueConsumers } from "../worker/consumers";
import {
  WORKER_HEARTBEAT_INTERVAL_MS,
  clearWorkerHeartbeat,
  writeWorkerHeartbeat,
} from "../worker/heartbeat";
import { waitForDatabase } from "../worker/database-ready";
import { drainStudyJobs, pruneInBatches } from "../worker/maintenance";
import { beginWorkerShutdown } from "../worker/shutdown";
import { startPeriodicTask, type PeriodicTask } from "../worker/periodic";
import { checkAndCompleteJob } from "./import-extraction";
import { recoverStuckDirectExtractions } from "./import-direct-extraction";
import { recoverCanvasExecutions } from "./execution-recovery";
import {
  processDiscoverJob,
  processCanvasFile,
  processCanvasExtract,
  recoverPendingCanvasExtracts,
  processExtractionRetry,
  recoverPendingExtractionRetries,
  processDirectExtraction,
  processMarkerComplete,
  processMarkerFailed,
} from "./import-worker";
import { dispatchFairCanvasFiles } from "./import-scheduler";
import { runImportedFileCacheRetention } from "./import-cache-retention";
import { purgeStaleStudyCaches } from "../study-map/cache";
import { dispatchCanvasJob, type CanvasJob } from "./job-dispatch";
import { unlessCanvasPaused } from "./content-policy";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MAX_CONCURRENT_JOBS = 10;

function positiveIntegerEnv(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

// give in-flight chat time to finish during deploys. Set the container stop
// timeout above this grace period with time left to close Redis and Postgres.
const SHUTDOWN_GRACE_MS = positiveIntegerEnv("WORKER_SHUTDOWN_GRACE_MS", 90_000);

// On unless explicitly disabled, so an existing worker keeps consuming Marker
// dispatches after an upgrade. The healthcheck uses the same parser.
const MARKER_DISPATCH_CONSUMER_ENABLED = markerDispatchConsumerEnabled();

export async function processCanvasJob(job: CanvasJob): Promise<void> {
  await monitorOperation("worker.canvas", () =>
    dispatchCanvasJob(job, {
      processDiscoverJob: unlessCanvasPaused(processDiscoverJob),
      processCanvasFile: unlessCanvasPaused(processCanvasFile),
      processCanvasExtract: unlessCanvasPaused(processCanvasExtract),
      processDirectExtraction,
      // a canvas-bound retry carries its import row. direct-upload retries don't
      processExtractionRetry: (data) =>
        data.importRecordId ? unlessCanvasPaused(processExtractionRetry)(data) : processExtractionRetry(data),
      processMarkerComplete,
      processMarkerFailed,
      dispatchMarkerJob,
      processVaultExport,
      processVaultImport,
      processNoteReindex: ({ noteId, userId }) =>
        monitorOperation("worker.note-reindex", () =>
          reindexNote(noteId, userId),
        ),
    }).then((handled) => {
      if (!handled) logger.warn("worker received an unknown queue job");
    }),
    job,
  );
}

// Run each step on its own so one failing repair does not skip the others.
async function runSteps(steps: Array<[step: string, work: () => Promise<unknown>, jobId?: string]>): Promise<void> {
  for (const [step, work, jobId] of steps) {
    try {
      await work();
    } catch (error) {
      logger.error("worker maintenance step failed", { step, jobId, error });
    }
  }
}

async function settleStuckJobs(): Promise<void> {
  const recovered = await recoverCanvasExecutions();
  const settled = await sql<{ id: string }[]>`
    SELECT job.id FROM app.canvas_import_jobs job WHERE job.type = 'canvas' AND job.status = 'processing'
      AND NOT EXISTS (SELECT 1 FROM app.canvas_imports child WHERE child.job_id = job.id
        AND child.status NOT IN ('complete', 'forbidden', 'error', 'cancelled'))
    LIMIT 50
  `;
  const jobIds = [...new Set([...recovered, ...settled.map((job) => job.id)])];
  await runSteps(jobIds.map((jobId) => ["complete canvas job", async () => {
    const [job] = await sql<{ user_id: string }[]>`
      SELECT user_id FROM app.canvas_import_jobs WHERE id = ${jobId}::uuid
    `;
    if (job) await checkAndCompleteJob(jobId, job.user_id);
  }, jobId]));
}

// Re-enqueue jobs whose publication was lost, without treating an active
// discovery as orphaned. The worker atomically claims queued work; resetting a
// stale discovery to queued makes that handoff safe across replicas.
// Deactivated accounts are skipped; their jobs are cancelled on deletion.
async function republishQueuedCanvasJobs(): Promise<void> {
  const queued = await sql<{ id: string; user_id: string; execution_attempts: number }[]>`
    UPDATE app.canvas_import_jobs job
    SET updated_at = NOW()
    FROM app.login l
    WHERE job.status = 'queued'
      AND job.type = 'canvas'
      AND job.updated_at < NOW() - INTERVAL '1 minute'
      AND l.user_id = job.user_id AND l.is_active AND l.deleted_at IS NULL
    RETURNING job.id, job.user_id, job.execution_attempts
  `;
  await runSteps(queued.map((row) => [
    "republish discovery",
    () => enqueueCanvasDiscoverJob(row.id, row.user_id, row.execution_attempts),
    row.id,
  ]));
}

async function recoverChatGenerations(): Promise<void> {
  if (getQueueProvider() !== "bullmq") return;
  const stale = await recoverStaleChatGenerations();
  await Promise.all(stale.map((generationId) => enqueueRecoveredChatGeneration(generationId)));
}

async function repairQueues(): Promise<void> {
  await runSteps([
    ["republish queued canvas jobs", unlessCanvasPaused(republishQueuedCanvasJobs)],
    ["recover chat generations", recoverChatGenerations],
    ["recover note reindexes", recoverNoteReindexes],
    // only ever picks canvas rows
    ["recover extraction retries", unlessCanvasPaused(() => recoverPendingExtractionRetries())],
    ["recover canvas extracts", unlessCanvasPaused(() => recoverPendingCanvasExtracts())],
    ["recover direct extracts", () => recoverStuckDirectExtractions()],
    ["recover marker dispatch", async () => {
      if (MARKER_DISPATCH_CONSUMER_ENABLED) await recoverMarkerDispatchJobs();
    }],
    ["dispatch canvas files", unlessCanvasPaused(() => dispatchFairCanvasFiles(MAX_CONCURRENT_JOBS))],
  ]);
}

async function pruneChatPayloads(): Promise<void> {
  const pruned = await pruneInBatches(pruneChatGenerationPayloads);
  logger.info("chat generation payloads pruned", { count: pruned });
}

async function refreshStudyPlans(): Promise<void> {
  const users = await sql<{ user_id: string }[]>`
    SELECT p.user_id FROM app.study_plans p
    JOIN app.login l ON l.user_id = p.user_id
    WHERE p.enabled AND l.is_active AND l.deleted_at IS NULL
  `;
  for (const { user_id } of users) {
    if (shuttingDown) break;
    try {
      const result = await syncAssignments(user_id);
      if (result.errors || (!result.synced && result.code !== "not_connected"))
        logger.warn("study assignment refresh incomplete");
    } catch (error) {
      logger.error("study assignment refresh failed", { error });
    }
    await runSteps([["refresh study plan", () => replan(user_id)]]);
  }
}

async function runDailyMaintenance(): Promise<void> {
  await runSteps([
    ["prune chat payloads", pruneChatPayloads],
    ["marketing retention", cleanupMarketingData],
    ["imported file cache retention", () => runImportedFileCacheRetention()],
    ["study cache retention", purgeStaleStudyCaches],
    // purging expired Trash roots can create external-cleanup tasks, so
    // process those second and let one daily pass finish both
    ["purge expired trash", purgeExpiredTrash],
    ["note deletion cleanup", processPendingNoteDeletionCleanup],
    ["expire chat tool actions", () => sql`DELETE FROM app.chat_tool_actions WHERE ${actionExpired()}`],
    ["trashed vector visibility", reconcileTrashedVectorVisibility],
    ["purge deleted accounts", purgeDeletedAccounts],
  ]);
}

await waitForDatabase(() => sql`SELECT 1`);

const consumers = await startQueueConsumers({
  processJob: processCanvasJob,
  processChatGeneration: (generationId, attemptsStarted, maxAttempts, message) =>
    monitorOperation("worker.chat", () =>
      processChatGeneration(generationId, attemptsStarted, maxAttempts),
      message,
    ),
  jobConcurrency: MAX_CONCURRENT_JOBS,
  chatConcurrency: positiveIntegerEnv("CHAT_GENERATION_CONCURRENCY", 2),
  markerDispatch: {
    enabled: MARKER_DISPATCH_CONSUMER_ENABLED,
    concurrency: positiveIntegerEnv("MARKER_DISPATCH_CONCURRENCY", 1),
  },
});

// declared before the tasks: runNow starts the study drain synchronously and
// it reads this flag between jobs
let shuttingDown = false;

const tasks: PeriodicTask[] = [
  startPeriodicTask("heartbeat", async () => {
    if (consumers.isRunning()) await writeWorkerHeartbeat();
  }, WORKER_HEARTBEAT_INTERVAL_MS, { runNow: true }),
  startPeriodicTask("repair queues", repairQueues, 30_000, { runNow: true }),
  startPeriodicTask("settle stuck jobs", settleStuckJobs, 5 * MINUTE_MS, { runNow: true }),
  startPeriodicTask("vault artifact cleanup", cleanupVaultArtifacts, 5 * MINUTE_MS, { runNow: true }),
  startPeriodicTask(
    "study jobs",
    () => drainStudyJobs(processNextStudyJob, () => shuttingDown),
    5_000,
    // a drain legitimately spans many provider calls
    { runNow: true, slowAfterMs: 10 * MINUTE_MS },
  ),
  startPeriodicTask("study map reconciliation", reconcileStudyMaps, MINUTE_MS, { runNow: true }),
  startPeriodicTask("refresh study plans", refreshStudyPlans, 6 * 60 * MINUTE_MS),
  startPeriodicTask("daily maintenance", runDailyMaintenance, DAY_MS, { runNow: true }),
];
logger.info("worker started");

function withinGrace(work: Promise<unknown>): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, SHUTDOWN_GRACE_MS);
    void work.finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  beginWorkerShutdown();
  logger.info("worker shutting down");
  for (const task of tasks) task.stop();
  await clearWorkerHeartbeat().catch(() => undefined);
  await withinGrace(Promise.allSettled([
    consumers.close(),
    ...tasks.map((task) => task.idle()),
  ]));
  await closeQueues().catch(() => undefined);
  await sql.end({ timeout: 3 }).catch(() => undefined);
  await flush(2000);
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
