import { monitorOperation } from "@/lib/monitoring/operations";
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import type { z } from "zod";
import sql from "@/database/pgsql";
import { ApiError } from "@/lib/api-errors";
import logger from "@/lib/logger";
import { getRequestId } from "@/lib/trace";
import { classifyStudySource } from "./classification";
import { studyProviderStatus } from "./config";
import { extractStudyPaper, proposeStudyTopics } from "./generation";
import {
  MAX_TAXONOMY_SOURCES,
  StudyJobError,
  failureMessage,
  mapChangedSince,
  messages,
  taxonomyPreview,
  validateClassification,
  validatePaper,
  type JobInput,
} from "./job-policy";
import { chooseSyllabus } from "./syllabus";
import { decisionCache, generationCache } from "./cache";
import {
  buildCourseOutline,
  fetchModuleDescriptor,
  moduleCode,
} from "./descriptor";
import { CanvasClient } from "@/lib/canvas/client";
import { loadCanvasCredentials } from "@/lib/canvas/credentials";
import { insertNoteWithTree } from "@/lib/notes/storage/create-note";
import {
  lockStudyMap,
  lockStudySource,
  lockStudySources,
  requireStudyMaterial,
  requireStudyMaterials,
  syncStudyMaterials,
  validateStudyAnchors,
  validateStudyTopics,
} from "./mutations";
import {
  classificationSchema,
  examStructureSchema,
  jobCreateSchema,
  taxonomyMeaning,
  topicSchema,
  type ClassificationResult,
  type ExamStructure,
  type SourceDocument,
  type StudyJobKind,
  type StudyTopic,
} from "./types";
import { canvasContentEnabled } from "@/lib/canvas/content-policy";

type Transaction = postgres.TransactionSql;

interface Candidate {
  note_id: string;
  needed: boolean;
  latest_failed: boolean;
  previous_hash: string | null;
  previous_note_id: string | null;
  previous_field: string | null;
}

interface ClaimedJob {
  id: string;
  user_id: string;
  map_id: string;
  note_id: string | null;
  kind: StudyJobKind;
  lease_token: string;
  request_id: string | null;
}

async function requireProvider(tx: Transaction, userId: string, kind: StudyJobKind): Promise<void> {
  try {
    const provider = await studyProviderStatus(userId, tx);
    if (kind === "classify" ? provider.ready : provider.generationReady) return;
  } catch {
    /* configuration errors must not expose environment values */
  }
  throw new ApiError(400, messages.configuration);
}

function requireTopics(topics: StudyTopic[], kind: StudyJobKind): void {
  if (kind !== "taxonomy" && !topics.some((topic) => topic.reviewed)) {
    throw new ApiError(400, messages.topics);
  }
}

async function requireCurrentTopicSources(
  tx: Transaction,
  userId: string,
  topics: StudyTopic[],
  kind: StudyJobKind,
): Promise<void> {
  if (kind === "taxonomy") return;
  try {
    await validateStudyAnchors(
      tx,
      userId,
      topics
        .filter((topic) => topic.reviewed)
        .flatMap((topic) => topic.sources),
    );
  } catch {
    throw new ApiError(409, messages.topicSources);
  }
}

async function readSource(
  tx: Transaction,
  userId: string,
  noteId: string,
): Promise<SourceDocument> {
  try {
    return await lockStudySource(tx, userId, noteId);
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 404)
      throw new StudyJobError(messages.source);
    if (error instanceof ApiError && error.statusCode === 422)
      throw new StudyJobError(messages.size);
    throw error;
  }
}

export async function enqueueStudyJobs(
  userId: string,
  mapId: string,
  input: z.infer<typeof jobCreateSchema>,
  options: { automatic?: boolean } = {},
): Promise<number> {
  const request = jobCreateSchema.parse(input);
  return sql.begin(async (tx) => {
    const map = await lockStudyMap(tx, userId, mapId);
    if (options.automatic && !map.auto_classify) return 0;
    await requireProvider(tx, userId, request.kind);
    requireTopics(topicSchema.array().max(80).parse(map.topics), request.kind);
    await requireCurrentTopicSources(
      tx,
      userId,
      topicSchema.array().parse(map.topics),
      request.kind,
    );
    if (request.kind === "taxonomy" && request.noteId !== null) {
      throw new ApiError(
        400,
        "Topic proposals use the map's selected syllabus note.",
      );
    }
    // without a syllabus, topics come from the materials themselves
    const [firstMaterial] =
      request.kind === "taxonomy" && !map.syllabus_note_id
        ? await tx<{ note_id: string }[]>`
          SELECT material.note_id FROM app.study_materials material
          JOIN app.notes n ON n.note_id = material.note_id AND n.user_id = material.user_id
          WHERE material.user_id = ${userId}::uuid AND material.map_id = ${mapId}::uuid AND NOT material.excluded
            AND n.deleted_at IS NULL AND NOT n.is_folder AND NOT n.is_import_cache_source
          ORDER BY n.created_at, n.note_id LIMIT 1
        `
        : [];
    if (
      request.kind === "taxonomy" &&
      !map.syllabus_note_id &&
      !firstMaterial
    ) {
      throw new ApiError(
        400,
        "Add notes to this module before finding topics.",
      );
    }
    const [active] = await tx<{ count: number }[]>`
      SELECT count(*)::int AS count FROM app.study_jobs
      WHERE user_id = ${userId}::uuid AND state IN ('pending', 'running')
    `;
    if (active.count >= 100) {
      if (options.automatic) return 0;
      throw new ApiError(
        400,
        "You already have 100 queued study jobs. Wait for them to finish before adding more.",
      );
    }
    const explicitNote =
      request.kind === "taxonomy"
        ? (map.syllabus_note_id ?? firstMaterial?.note_id ?? null)
        : request.noteId;
    // the reconciler runs this every minute for every map, so the skip checks for
    // unchanged materials come back with the candidates instead of as per-note queries
    const candidates: Candidate[] = explicitNote
      ? [
          {
            note_id: explicitNote,
            needed: true,
            latest_failed: false,
            previous_hash: null,
            previous_note_id: null,
            previous_field: null,
          },
        ]
      : await tx<Candidate[]>`
      SELECT material.note_id,
        CASE WHEN ${request.kind} = 'paper' THEN
          paper.note_id IS NULL OR paper.taxonomy_version <> ${map.taxonomy_version}
        ELSE material.status IN ('unclassified', 'stale') OR material.taxonomy_version <> ${map.taxonomy_version}
        END AS needed,
        COALESCE(latest.state = 'failed', FALSE) AS latest_failed,
        CASE WHEN ${request.kind} = 'paper' THEN paper.source_hash ELSE material.source_hash END AS previous_hash,
        CASE WHEN ${request.kind} = 'paper' THEN paper.structure #>> '{questions,0,source,noteId}'
          ELSE material.classification #>> '{rawDecisions,0,anchor,noteId}' END AS previous_note_id,
        CASE WHEN ${request.kind} = 'paper' THEN paper.structure #>> '{questions,0,source,field}'
          ELSE material.classification #>> '{rawDecisions,0,anchor,field}' END AS previous_field
      FROM app.study_materials material
      JOIN app.notes n ON n.note_id = material.note_id AND n.user_id = material.user_id
      LEFT JOIN app.study_papers paper ON paper.map_id = material.map_id AND paper.note_id = material.note_id
      LEFT JOIN (
        SELECT DISTINCT ON (note_id) note_id, state FROM app.study_jobs
        WHERE user_id = ${userId}::uuid AND map_id = ${mapId}::uuid AND kind = ${request.kind} AND note_id IS NOT NULL
        ORDER BY note_id, created_at DESC, id DESC
      ) latest ON latest.note_id = material.note_id
      WHERE material.user_id = ${userId}::uuid AND material.map_id = ${mapId}::uuid AND NOT material.excluded
        AND n.deleted_at IS NULL AND NOT n.is_folder AND NOT n.is_import_cache_source
        AND EXISTS (SELECT 1 FROM app.tree_items t WHERE t.note_id = n.note_id AND t.user_id = n.user_id)
        AND (${request.kind} <> 'paper' OR COALESCE(material.overrides->>'kind', material.kind) = 'past_paper')
      ORDER BY material.updated_at, material.note_id LIMIT 500
    `;
    let inserted = 0;
    const limit = Math.min(50, 100 - active.count);
    // locks and reads a batch of materials per round trip; the reconciler used to spend
    // three queries on every unchanged material of every map each minute
    for (let start = 0; start < candidates.length && inserted < limit; ) {
      const batch: Candidate[] = [];
      for (; start < candidates.length && batch.length < 50; start++) {
        const candidate = candidates[start];
        if (options.automatic && candidate.latest_failed) continue;
        if (options.automatic && explicitNote) {
          const [latest] = await tx<{ state: string }[]>`
            SELECT state FROM app.study_jobs WHERE user_id = ${userId}::uuid AND map_id = ${mapId}::uuid
              AND kind = ${request.kind} AND note_id IS NOT DISTINCT FROM ${request.kind === "taxonomy" ? null : candidate.note_id}::uuid
            ORDER BY created_at DESC, id DESC LIMIT 1
          `;
          if (latest?.state === "failed") continue;
        }
        batch.push(candidate);
      }
      const ids = batch.map((candidate) => candidate.note_id);
      await requireStudyMaterials(tx, userId, mapId, ids);
      const sources = await lockStudySources(tx, userId, ids);
      for (const candidate of batch) {
        if (inserted >= limit) break;
        const source = sources.get(candidate.note_id);
        if (!source || source instanceof ApiError) {
          const message =
            source?.statusCode === 422 ? messages.size : messages.source;
          if (explicitNote) throw new ApiError(400, message);
          continue;
        }
        if (!source.text.trim()) {
          if (explicitNote) throw new ApiError(400, messages.text);
          continue;
        }
        if (
          !explicitNote &&
          !candidate.needed &&
          candidate.previous_hash === source.hash &&
          candidate.previous_note_id === source.noteId &&
          candidate.previous_field === source.field
        )
          continue;
        const rows = await tx<{ id: string }[]>`
          INSERT INTO app.study_jobs (user_id, map_id, note_id, kind, request_id)
          VALUES (${userId}::uuid, ${mapId}::uuid, ${request.kind === "taxonomy" ? null : candidate.note_id}::uuid, ${request.kind}, ${getRequestId() ?? null})
          ON CONFLICT DO NOTHING RETURNING id
        `;
        inserted += rows.length;
      }
    }
    return inserted;
  });
}

async function claimJob(): Promise<ClaimedJob | undefined> {
  return sql.begin(async (tx) => {
    await tx`
      WITH expired AS (
        SELECT id FROM app.study_jobs WHERE state = 'running' AND lease_until <= clock_timestamp()
        ORDER BY lease_until, id LIMIT 50 FOR UPDATE SKIP LOCKED
      )
      UPDATE app.study_jobs job SET state = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'pending' END,
        error = CASE WHEN attempts >= 3 THEN ${messages.expired} ELSE NULL END,
        lease_until = NULL, lease_token = NULL, updated_at = NOW()
      FROM expired WHERE job.id = expired.id
    `;
    const [job] = await tx<ClaimedJob[]>`
      WITH next AS (
        SELECT id FROM app.study_jobs WHERE state = 'pending' AND attempts < 3
        ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE app.study_jobs job SET state = 'running', attempts = attempts + 1,
        lease_token = ${randomUUID()}::uuid, lease_until = clock_timestamp() + INTERVAL '5 minutes', error = NULL, updated_at = NOW()
      FROM next WHERE job.id = next.id
      RETURNING job.id, job.user_id, job.map_id, job.note_id, job.kind, job.lease_token, job.request_id
    `;
    return job;
  });
}

async function readJobInput(job: ClaimedJob): Promise<JobInput> {
  return sql.begin(async (tx) => {
    const map = await lockStudyMap(tx, job.user_id, job.map_id);
    await requireProvider(tx, job.user_id, job.kind);
    const topics = topicSchema.array().max(80).parse(map.topics);
    requireTopics(topics, job.kind);
    await requireCurrentTopicSources(tx, job.user_id, topics, job.kind);
    if (job.kind === "taxonomy") {
      const rows = await tx<{ note_id: string }[]>`
        SELECT material.note_id FROM app.study_materials material
        JOIN app.notes n ON n.note_id = material.note_id AND n.user_id = material.user_id
        WHERE material.user_id = ${job.user_id}::uuid AND material.map_id = ${job.map_id}::uuid AND NOT material.excluded
          AND n.deleted_at IS NULL AND NOT n.is_folder AND NOT n.is_import_cache_source
          AND COALESCE(material.overrides->>'kind', material.kind) <> 'past_paper'
          AND EXISTS (SELECT 1 FROM app.tree_items t WHERE t.note_id = n.note_id AND t.user_id = n.user_id)
        ORDER BY (n.note_id = ${map.syllabus_note_id}::uuid) DESC NULLS LAST, n.created_at, n.note_id
        LIMIT ${MAX_TAXONOMY_SOURCES}
      `;
      const sources: SourceDocument[] = [];
      let syllabusIncluded = false;
      for (const row of rows) {
        try {
          const source = await readSource(tx, job.user_id, row.note_id);
          if (!source.text.trim()) continue;
          // the syllabus sorts first; a removed, empty or oversized one must not promote a lecture in its place
          if (!sources.length && row.note_id === map.syllabus_note_id)
            syllabusIncluded = true;
          sources.push(source);
        } catch (error) {
          // an unreadable or oversized material is left out of the proposal, not fatal
          if (!(error instanceof StudyJobError)) throw error;
        }
      }
      if (!sources.length) throw new StudyJobError(messages.text);
      return {
        source: sources[0],
        sources,
        syllabusNoteId: map.syllabus_note_id,
        syllabusIncluded,
        topics,
        noteId: sources[0].noteId,
        version: map.version,
        taxonomyVersion: map.taxonomy_version,
        academicYear: map.academic_year,
      };
    }
    const noteId = job.note_id;
    if (!noteId) throw new StudyJobError(messages.source);
    try {
      await requireStudyMaterial(tx, job.user_id, job.map_id, noteId);
    } catch (error) {
      if (error instanceof ApiError && error.statusCode === 404)
        throw new StudyJobError(messages.material);
      throw error;
    }
    const source = await readSource(tx, job.user_id, noteId);
    if (!source.text.trim()) throw new StudyJobError(messages.text);
    return {
      source,
      sources: [source],
      syllabusNoteId: map.syllabus_note_id,
      syllabusIncluded: false,
      topics,
      noteId,
      version: map.version,
      taxonomyVersion: map.taxonomy_version,
      academicYear: map.academic_year,
    };
  });
}

async function currentSource(
  tx: Transaction,
  job: ClaimedJob,
  input: JobInput,
): Promise<SourceDocument> {
  try {
    await requireStudyMaterial(tx, job.user_id, job.map_id, input.noteId);
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 404)
      throw new StudyJobError(messages.material);
    throw error;
  }
  const source = await readSource(tx, job.user_id, input.noteId);
  if (
    source.hash !== input.source.hash ||
    source.noteId !== input.source.noteId ||
    source.field !== input.source.field
  )
    throw new StudyJobError(messages.changed);
  return source;
}

async function publishJob(
  job: ClaimedJob,
  input: JobInput,
  result: ClassificationResult | ExamStructure | StudyTopic[],
  signal: AbortSignal,
): Promise<void> {
  await sql.begin(async (tx) => {
    signal.throwIfAborted();
    const map = await lockStudyMap(tx, job.user_id, job.map_id);
    if (mapChangedSince(job.kind, map, input))
      throw new StudyJobError(messages.mapChanged);
    await requireCurrentTopicSources(
      tx,
      job.user_id,
      topicSchema.array().parse(map.topics),
      job.kind,
    );
    // a proposal reads many sources; its quotes are rechecked against current text below instead
    const source =
      job.kind === "taxonomy"
        ? input.source
        : await currentSource(tx, job, input);
    const [lease] = await tx<{ id: string }[]>`
      SELECT id FROM app.study_jobs WHERE id = ${job.id}::uuid AND state = 'running'
        AND lease_token = ${job.lease_token}::uuid AND lease_until > clock_timestamp() FOR UPDATE
    `;
    if (!lease) throw new StudyJobError(messages.lease);
    signal.throwIfAborted();
    if (job.kind === "taxonomy") {
      const topics = topicSchema.array().max(80).parse(result);
      validateStudyTopics(topics);
      await validateStudyAnchors(
        tx,
        job.user_id,
        topics.flatMap((topic) => topic.sources),
      );
      const changed = taxonomyMeaning(input.topics) !== taxonomyMeaning(topics);
      await tx`
        UPDATE app.study_maps SET topics = ${JSON.stringify(topics)}::text::jsonb,
          taxonomy_version = taxonomy_version + ${changed ? 1 : 0}, version = version + 1, updated_at = NOW()
        WHERE id = ${job.map_id}::uuid AND user_id = ${job.user_id}::uuid
      `;
      if (changed)
        await tx`UPDATE app.study_materials SET status = 'stale'
        WHERE user_id = ${job.user_id}::uuid AND map_id = ${job.map_id}::uuid AND status <> 'unclassified'`;
    } else if (job.kind === "classify") {
      const classification = validateClassification(
        classificationSchema.parse(result),
        source,
        input.topics,
      );
      await tx`
        UPDATE app.study_materials SET kind = ${classification.kind}, labels = ${classification.labels}::text[],
          associations = ${JSON.stringify(classification.associations)}::text::jsonb, classification = ${JSON.stringify(classification)}::text::jsonb,
          source_hash = ${source.hash}, taxonomy_version = ${map.taxonomy_version}, status = 'classified', classified_at = NOW(), updated_at = NOW()
        WHERE map_id = ${job.map_id}::uuid AND user_id = ${job.user_id}::uuid AND note_id = ${input.noteId}::uuid
      `;
    } else {
      const structure = validatePaper(
        examStructureSchema.parse(result),
        source,
        input.topics,
      );
      await tx`
        INSERT INTO app.study_papers (map_id, user_id, note_id, source_hash, taxonomy_version, reviewed, structure)
        VALUES (${job.map_id}::uuid, ${job.user_id}::uuid, ${input.noteId}::uuid, ${source.hash}, ${map.taxonomy_version}, FALSE, ${JSON.stringify(structure)}::text::jsonb)
        ON CONFLICT (map_id, note_id) DO UPDATE SET source_hash = EXCLUDED.source_hash,
          taxonomy_version = EXCLUDED.taxonomy_version, reviewed = FALSE, structure = EXCLUDED.structure, updated_at = NOW()
      `;
    }
    signal.throwIfAborted();
    const completed = await tx<{ id: string }[]>`
      UPDATE app.study_jobs SET state = 'completed', error = NULL, lease_until = NULL, lease_token = NULL, updated_at = NOW()
      WHERE id = ${job.id}::uuid AND state = 'running' AND lease_token = ${job.lease_token}::uuid
        AND lease_until > clock_timestamp() RETURNING id
    `;
    if (!completed.length) throw new StudyJobError(messages.lease);
  });
}

let processing = false;

export async function processNextStudyJob(): Promise<boolean> {
  if (processing) return false;
  processing = true;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let renewing: Promise<void> | undefined;
  try {
    const job = await claimJob();
    if (!job) return false;
    const controller = new AbortController();
    heartbeat = setInterval(() => {
      if (renewing || controller.signal.aborted) return;
      renewing = (async () => {
        try {
          const renewed = await sql<{ id: string }[]>`
            UPDATE app.study_jobs SET lease_until = clock_timestamp() + INTERVAL '5 minutes', updated_at = NOW()
            WHERE id = ${job.id}::uuid AND state = 'running' AND lease_token = ${job.lease_token}::uuid
              AND lease_until > clock_timestamp() RETURNING id
          `;
          if (!renewed.length) controller.abort();
        } catch {
          controller.abort();
        }
      })().finally(() => {
        renewing = undefined;
      });
    }, 30_000);
    heartbeat.unref();
    try {
      await monitorOperation(`study.${job.kind}`, async () => {
        const input = await readJobInput(job);
        controller.signal.throwIfAborted();
        const result =
          job.kind === "taxonomy"
            ? await (async () => {
                const { sources, ...preview } = taxonomyPreview(input);
                return proposeStudyTopics(
                  sources,
                  input.topics,
                  controller.signal,
                  {
                    ...preview,
                    cache: generationCache,
                    userId: job.user_id,
                  },
                );
              })()
            : job.kind === "classify"
              ? await classifyStudySource(
                  input.source,
                  input.topics,
                  controller.signal,
                  decisionCache,
                  job.user_id,
                )
              : await extractStudyPaper(
                  input.source,
                  input.topics,
                  input.academicYear,
                  controller.signal,
                  job.user_id,
                );
        await publishJob(job, input, result, controller.signal);
        if (job.kind === "taxonomy")
          await classifyAutomatically(job.user_id, job.map_id);
      }, {
        id: job.id,
        name: `study-${job.kind}`,
        data: { noteId: job.note_id, studyMapId: job.map_id, requestId: job.request_id },
      });
    } catch (error) {
      const safeMessage = failureMessage(error, controller.signal.aborted);
      await sql`
        UPDATE app.study_jobs SET state = 'failed', error = ${safeMessage}, lease_until = NULL, lease_token = NULL, updated_at = NOW()
        WHERE id = ${job.id}::uuid AND state = 'running' AND lease_token = ${job.lease_token}::uuid
          AND lease_until > clock_timestamp()
      `;
    }
    return true;
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    if (renewing) await renewing;
    processing = false;
  }
}

async function classifyAutomatically(userId: string, mapId: string) {
  try {
    await enqueueStudyJobs(
      userId,
      mapId,
      { kind: "classify", noteId: null },
      { automatic: true },
    );
  } catch (error) {
    // an unconfigured provider or stale topic source leaves the map for manual review
    if (!(error instanceof ApiError)) throw error;
  }
}

// a course with nothing to outline would otherwise call Canvas every reconciliation pass;
// retrying every few minutes still picks up module folders while an import is running
const OUTLINE_RETRY_MS = 10 * 60_000;
const outlineMisses = new Map<string, number>();

/**
 * a course outline from free sources, gathered before any lock is held: the public module
 * descriptor for Galway courses, the Canvas syllabus and home page, and the imported module folders
 */
async function outlineFor(
  userId: string,
  mapId: string,
): Promise<{ title: string; body: string } | null> {
  const [row] = await sql<
    Array<{
      root: string;
      title: string;
      course: string;
      domain: string | null;
    }>
  >`
    SELECT folder.note_id AS root, folder.title, map.canvas_course_id AS course, login.canvas_domain AS domain
    FROM app.study_maps map
    JOIN app.login login ON login.user_id = map.user_id
    JOIN app.notes folder ON folder.note_id = map.root_note_id AND folder.user_id = map.user_id
    WHERE map.id = ${mapId}::uuid AND map.user_id = ${userId}::uuid
      AND map.auto_classify AND map.syllabus_note_id IS NULL AND map.canvas_course_id IS NOT NULL
      AND folder.deleted_at IS NULL
  `;
  if (!row) return null;
  const missed = outlineMisses.get(mapId);
  if (missed !== undefined && Date.now() - missed < OUTLINE_RETRY_MS)
    return null;
  const code = moduleCode(row.title);
  const modules = await sql<{ title: string }[]>`
    SELECT n.title FROM app.notes n JOIN app.tree_items t ON t.note_id = n.note_id AND t.user_id = n.user_id
    WHERE n.user_id = ${userId}::uuid AND t.parent_id = ${row.root}::uuid AND n.is_folder
      AND n.deleted_at IS NULL AND n.canvas_module_id IS NOT NULL
    ORDER BY n.created_at, n.note_id
  `;
  const [descriptor, canvas] = await Promise.all([
    // module codes are only meaningful against the university that issued them
    code && /galway/i.test(row.domain ?? "")
      ? fetchModuleDescriptor(code)
      : null,
    (async () => {
      // the syllabus and home page are the lecturer's own writing
      if (!canvasContentEnabled()) return null;
      const credentials = await loadCanvasCredentials(userId).catch(() => null);
      if (!credentials) return null;
      return new CanvasClient(credentials.domain, credentials.token)
        .getCourseOutline(row.course)
        .catch(() => null);
    })(),
  ]);
  const title = code ?? row.title;
  const body = buildCourseOutline({
    title,
    descriptor,
    syllabus: canvas?.syllabus ?? null,
    frontPage: canvas?.frontPage ?? null,
    modules: modules.map((module) => module.title),
  });
  if (!body) {
    outlineMisses.set(mapId, Date.now());
    return null;
  }
  outlineMisses.delete(mapId);
  return { title: `${title} course outline`, body };
}

/**
 * brings an opted-in map up to date without user input: pulls in its sources, adds the
 * public module descriptor or picks a syllabus, proposes topics once from all of its
 * material, then classifies new or changed material
 */
async function autoConfigureStudyMap(
  userId: string,
  mapId: string,
): Promise<void> {
  await syncStudyMaterials(userId, mapId);
  const outline = await outlineFor(userId, mapId);
  const map = await sql.begin(async (tx) => {
    const map = await lockStudyMap(tx, userId, mapId);
    if (!map.auto_classify || map.syllabus_note_id) return map;
    let syllabusId: string | null = null;
    if (outline && map.root_note_id) {
      const title = outline.title;
      const [existing] = await tx<{ note_id: string }[]>`
        SELECT n.note_id FROM app.notes n
        JOIN app.tree_items t ON t.note_id = n.note_id AND t.user_id = n.user_id
        WHERE n.user_id = ${userId}::uuid AND t.parent_id = ${map.root_note_id}::uuid
          AND n.title = ${title} AND n.deleted_at IS NULL AND NOT n.is_folder
        LIMIT 1
      `;
      syllabusId =
        existing?.note_id ??
        (
          await insertNoteWithTree(tx, {
            noteId: randomUUID(),
            userId,
            title,
            content: outline.body,
            isFolder: false,
            parentId: map.root_note_id,
          })
        ).noteId;
      // an outline the student removed from the map stays removed
      await tx`
        INSERT INTO app.study_materials (map_id, user_id, note_id)
        VALUES (${mapId}::uuid, ${userId}::uuid, ${syllabusId}::uuid) ON CONFLICT (map_id, note_id) DO NOTHING
      `;
    } else {
      const candidates = await tx<Array<{ noteId: string; title: string }>>`
        SELECT n.note_id AS "noteId", n.title FROM app.study_materials material
        JOIN app.notes n ON n.note_id = material.note_id AND n.user_id = material.user_id
        WHERE material.user_id = ${userId}::uuid AND material.map_id = ${mapId}::uuid AND NOT material.excluded
          AND n.deleted_at IS NULL AND NOT n.is_folder AND NOT n.is_import_cache_source
        ORDER BY n.created_at, n.note_id
      `;
      syllabusId = chooseSyllabus(candidates)?.noteId ?? null;
    }
    if (!syllabusId) return map;
    await tx`
      UPDATE app.study_maps SET syllabus_note_id = ${syllabusId}::uuid, version = version + 1, updated_at = NOW()
      WHERE id = ${mapId}::uuid AND user_id = ${userId}::uuid
    `;
    return { ...map, syllabus_note_id: syllabusId };
  });
  if (!map.auto_classify) return;
  if (topicSchema.array().parse(map.topics).length > 0) {
    await classifyAutomatically(userId, mapId);
    return;
  }
  // propose once per map, after imports settle, so the topics see the whole course;
  // an empty or rejected proposal must not rerun a paid call every minute
  const [blocked] = await sql<{ reason: string }[]>`
    SELECT 'proposed' AS reason FROM app.study_jobs
    WHERE user_id = ${userId}::uuid AND map_id = ${mapId}::uuid AND kind = 'taxonomy'
    UNION ALL
    SELECT 'importing' FROM app.canvas_import_jobs
    WHERE user_id = ${userId}::uuid AND status IN ('queued', 'discovering', 'processing')
    LIMIT 1
  `;
  if (blocked) return;
  try {
    await enqueueStudyJobs(
      userId,
      mapId,
      { kind: "taxonomy", noteId: null },
      { automatic: true },
    );
  } catch (error) {
    // no generation provider or no readable material yet: the map still shows its weeks
    if (!(error instanceof ApiError)) throw error;
  }
}

let reconciliationCursor = "00000000-0000-0000-0000-000000000000";
let reconciling = false;

/**
 * runs automatic setup after the student's own change has already been saved, so a failure
 * here must not fail that request. the worker retries within a minute. returns the
 * student-facing reason when setup was refused, such as an oversized folder
 */
export async function autoConfigureStudyMapSafely(
  userId: string,
  mapId: string,
): Promise<string | null> {
  try {
    await autoConfigureStudyMap(userId, mapId);
    return null;
  } catch (error) {
    if (error instanceof ApiError) return error.userMessage;
    logger.warn("study map automatic setup failed", { error });
    return null;
  }
}

export async function reconcileStudyMaps(): Promise<void> {
  if (reconciling) return;
  reconciling = true;
  try {
    // deactivated accounts would otherwise keep queueing classification work
    const maps = await sql<Array<{ id: string; user_id: string }>>`
      SELECT map.id, map.user_id FROM app.study_maps map
      JOIN app.login l ON l.user_id = map.user_id AND l.is_active AND l.deleted_at IS NULL
      WHERE map.auto_classify AND map.id > ${reconciliationCursor}::uuid
        AND NOT app.course_archived(map.user_id, map.canvas_course_id::bigint)
      ORDER BY map.id LIMIT 50
    `;
    reconciliationCursor =
      maps.length === 50
        ? maps[maps.length - 1].id
        : "00000000-0000-0000-0000-000000000000";
    // one broken map, or a database blip on it, must not skip the rest of the batch
    for (const map of maps)
      await autoConfigureStudyMapSafely(map.user_id, map.id);
  } finally {
    reconciling = false;
  }
}
