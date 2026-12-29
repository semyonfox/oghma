/**
 * Vault Import Worker
 * Streams a zip file from S3, creates folders + notes in the user's tree,
 * and runs the full RAG pipeline (OCR, chunking, embeddings) on supported file types.
 *
 * ZIP parsing and its resource limits live in ./zip-stream.
 */

import { reportNoText } from "@/lib/ingestion/no-text";
import logger from "../logger";
import type postgres from "postgres";
import sql from "../../database/pgsql";
import { v4 as uuidv4 } from "uuid";
import { chunkText } from "../rag/chunking.ts";
import { NoteChangedDuringIndexError, replaceNoteEmbeddings } from "../rag/indexing.ts";
import { stripMarkdown } from "../rag/strip-markdown.ts";
import { decodeTextFile } from "../text-sanitize.ts";
import { getStorageProvider } from "../storage/init.ts";
import type { StoreProvider } from "../storage/base";
import { insertNoteWithTree } from "../notes/storage/create-note";
import { lockUserTree } from "../notes/storage/lock-user-tree";
import { moveNoteToExtractionBundle } from "../notes/extraction-bundle";
import { extractWithMarker } from "../marker/ocr.ts";
import { markerQueueEnabled, submitMarkerJob } from "../marker/serverless.ts";
import {
  markerAssetPrefix,
  persistMarkerAssetsForNote,
} from "../marker/output.ts";
import {
  ensureFolderPath,
  assertVaultImportJobActive,
  VaultImportCancelledError,
  VaultTreeParentUnavailableError,
  type VaultImportClaim,
} from "./tree-builder";
import {
  processVaultZipStream,
  refusedEntriesMessage,
  VaultUserError,
  type VaultArchiveEntry,
} from "./zip-stream";
import {
  hashContent,
  importPlanSchema,
  loadVaultContents,
  planImport,
  scanFile,
  type PlannedFile,
  type ScannedFile,
} from "./import-plan";
import {
  heartbeatVaultJob,
  markVaultJobCancelled,
  markVaultJobFailed,
} from "./jobs";
import { sendVaultImportCompleteEmail } from "../email";

const PROCESSABLE_EXTS = new Set([
  "pdf",
  "docx",
  "doc",
  "pptx",
  "ppt",
  "md",
  "markdown",
  "txt",
]);

const EXT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ppt: "application/vnd.ms-powerpoint",
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
};

// quiz seeding only needs a sample, never every chunk of a large vault
const QUIZ_SEED_CHUNK_SAMPLE = 500;

function getMimeType(filename: string | null | undefined): string | null {
  const ext = filename?.toLowerCase().split(".").pop();
  return ext && EXT_MIME[ext] ? EXT_MIME[ext] : null;
}

function isProcessable(filename: string | null | undefined): boolean {
  const ext = filename?.toLowerCase().split(".").pop();
  return Boolean(ext && PROCESSABLE_EXTS.has(ext));
}

/**
 * Every archive entry gets its own object, even when the ZIP repeats a path.
 * Two notes sharing one key would let deleting either remove the other's
 * bytes. The job prefix stays first so Clear Vault can sweep the whole job.
 */
function vaultSourceObjectKey(
  userId: string,
  jobId: string,
  filename: string,
): string {
  return `vault/${userId}/${jobId}/${uuidv4()}/${filename}`;
}

async function isActiveNote(userId: string, noteId: string): Promise<boolean> {
  const [note] = await sql`
    SELECT note_id
    FROM app.notes
    WHERE note_id = ${noteId}::uuid
      AND user_id = ${userId}::uuid
      AND deleted_at IS NULL
    LIMIT 1
  `;
  return Boolean(note);
}

interface PublishedEntry {
  noteId: string;
  parentId: string | null;
  s3Key: string;
  finished: boolean;
}

/**
 * The live note an earlier, interrupted run published for this archive entry.
 * A note the user has since moved to Trash does not count, so importing the
 * archive again brings that file back.
 */
async function findPublishedEntry(
  tx: postgres.TransactionSql,
  userId: string,
  entry: VaultArchiveEntry,
): Promise<PublishedEntry | null> {
  const [row] = await tx<{
    note_id: string;
    parent_id: string | null;
    s3_key: string;
    finished: boolean;
  }[]>`
    SELECT entry.note_id, tree.parent_id, note.s3_key, entry.finished_at IS NOT NULL AS finished
    FROM app.vault_import_entries entry
    JOIN app.notes note
      ON note.note_id = entry.note_id AND note.user_id = entry.user_id
     AND note.deleted_at IS NULL AND note.s3_key IS NOT NULL
    LEFT JOIN app.tree_items tree
      ON tree.note_id = note.note_id AND tree.user_id = note.user_id
    WHERE entry.user_id = ${userId}::uuid
      AND entry.archive_fingerprint = ${entry.archive}
      AND entry.entry_index = ${entry.index}
  `;
  return row
    ? { noteId: row.note_id, parentId: row.parent_id, s3Key: row.s3_key, finished: row.finished }
    : null;
}

async function finishEntry(userId: string, entry: VaultArchiveEntry): Promise<void> {
  await sql`
    UPDATE app.vault_import_entries SET finished_at = NOW()
    WHERE user_id = ${userId}::uuid
      AND archive_fingerprint = ${entry.archive}
      AND entry_index = ${entry.index}
  `;
}

/**
 * The extracted note for one source file, matched by that source and never by
 * title. Matching a title would overwrite a note the user already had (or
 * another file from the same ZIP) with OCR output. Returns the stored text the
 * caller may replace, or null once the user has edited it.
 */
async function ensureCompanionNote(
  userId: string,
  sourceNoteId: string,
  title: string,
  parentId: string | null,
  content: string,
  claim: VaultImportClaim,
): Promise<{ noteId: string; content: string } | null> {
  const noteId = uuidv4();
  return sql.begin(async (tx: postgres.TransactionSql) => {
    await lockUserTree(tx, userId);
    await assertVaultImportJobActive(tx, userId, claim);
    const [existing] = await tx<{ note_id: string; content: string | null; edited: boolean }[]>`
      SELECT note_id, content, edited_at IS NOT NULL AS edited
      FROM app.notes
      WHERE user_id = ${userId}::uuid
        AND extracted_from_note_id = ${sourceNoteId}::uuid
        AND deleted_at IS NULL
      ORDER BY created_at
      LIMIT 1
    `;
    if (existing) {
      return existing.edited
        ? null
        : { noteId: existing.note_id, content: existing.content ?? "" };
    }
    await insertNoteWithTree(tx, {
      noteId,
      userId,
      title,
      content,
      isFolder: false,
      parentId,
      // the import indexes its notes itself, marker pdfs with page numbers
      requestReindex: false,
    });
    await tx`
      UPDATE app.notes n
      SET extracted_from_note_id = source.note_id, canvas_course_id = source.canvas_course_id,
          canvas_academic_year = source.canvas_academic_year
      FROM app.notes source
      WHERE n.note_id = ${noteId}::uuid AND n.user_id = ${userId}::uuid
        AND source.note_id = ${sourceNoteId}::uuid AND source.user_id = n.user_id
    `;
    return { noteId, content };
  });
}

interface PersistVaultSourceFileInput {
  storage: Pick<StoreProvider, "putObject" | "deleteObject">;
  userId: string;
  title: string;
  parentId: string | null;
  s3Key: string;
  content: string;
  mimeType: string;
  buffer: Buffer;
  claim: VaultImportClaim;
  entry: VaultArchiveEntry;
  vaultPath: string;
  course: PlannedFile["course"];
}

/**
 * Write bytes first, then atomically attach their note/tree ownership and
 * record which archive entry they came from.
 */
export async function persistVaultSourceFile({
  storage,
  userId,
  title,
  parentId,
  s3Key,
  content,
  mimeType,
  buffer,
  claim,
  entry,
  vaultPath,
  course,
}: PersistVaultSourceFileInput): Promise<PublishedEntry> {
  await storage.putObject(s3Key, buffer, { contentType: mimeType });

  const noteId = uuidv4();
  let published: PublishedEntry | null;
  try {
    published = await sql.begin(async (tx: postgres.TransactionSql) => {
      // lock first: a worker that just lost this job may be mid-commit on this entry
      await lockUserTree(tx, userId);
      await assertVaultImportJobActive(tx, userId, claim);
      const existing = await findPublishedEntry(tx, userId, entry);
      if (existing) return existing;
      await insertNoteWithTree(tx, {
        noteId,
        userId,
        title,
        content,
        isFolder: false,
        parentId,
        s3Key,
        canvasCourseId: course?.id,
        canvasAcademicYear: course?.year,
        requestReindex: false,
      });
      await tx`
        INSERT INTO app.attachments (
          id, note_id, user_id, filename, s3_key, mime_type, file_size
        ) VALUES (
          ${uuidv4()}::uuid,
          ${noteId}::uuid,
          ${userId}::uuid,
          ${title},
          ${s3Key},
          ${mimeType},
          ${buffer.length}
        )
      `;
      // a conflict means the earlier note is in Trash, so this one replaces it
      await tx`
        INSERT INTO app.vault_import_entries (
          user_id, archive_fingerprint, entry_index, note_id
        ) VALUES (
          ${userId}::uuid, ${entry.archive}, ${entry.index}, ${noteId}::uuid
        )
        ON CONFLICT (user_id, archive_fingerprint, entry_index)
        DO UPDATE SET note_id = EXCLUDED.note_id, finished_at = NULL
      `;
      await tx`
        INSERT INTO app.vault_import_items (user_id, note_id, job_id, vault_path, content_hash)
        VALUES (${userId}::uuid, ${noteId}::uuid, ${claim.jobId}::uuid, ${vaultPath}, ${hashContent(buffer)})
      `;
      return null;
    });
  } catch (relationalError) {
    try {
      await storage.deleteObject(s3Key);
    } catch (cleanupError) {
      throw new AggregateError(
        [relationalError, cleanupError],
        `Failed to persist ${s3Key} and remove its uploaded object`,
      );
    }
    throw relationalError;
  }

  // The source note is now durable even though OCR/embeddings may still be
  // running. Publish its branch only after the transaction succeeds so the
  // sidebar can show meaningful import progress without exposing rollbacks.
  if (!published) return { noteId, parentId, s3Key, finished: false };
  await storage.deleteObject(s3Key).catch((cleanupError) => {
    logger.warn("vault import duplicate object cleanup failed", { error: cleanupError });
  });
  return published;
}

export async function processRagPipeline(
  noteId: string,
  userId: string,
  parentFolderId: string | null,
  buffer: Buffer,
  opts: { filename: string; mimeType: string | null; claim: VaultImportClaim; s3Key?: string },
): Promise<void> {
  const { filename, mimeType } = opts;
  const isText = mimeType?.startsWith("text/");

  if (!isText && markerQueueEnabled()) {
    const sourceKey = opts.s3Key;
    if (!sourceKey) throw new Error("Vault extraction requires a stored source file");
    const alreadyQueued = await sql.begin(async (tx: postgres.TransactionSql) => {
      await lockUserTree(tx, userId);
      await assertVaultImportJobActive(tx, userId, opts.claim);
      const [source] = await tx`
        SELECT note_id FROM app.notes
        WHERE note_id = ${noteId}::uuid AND user_id = ${userId}::uuid
          AND deleted_at IS NULL
        FOR SHARE
      `;
      if (!source) throw new VaultImportCancelledError();
      // a second submission would pay for the conversion again
      const [markerJob] = await tx`
        SELECT callback_id FROM app.marker_jobs
        WHERE note_id = ${noteId}::uuid AND user_id = ${userId}::uuid
          AND status NOT IN ('failed', 'invalid_result', 'cancelled')
        LIMIT 1
      `;
      if (markerJob) return true;
      await tx`
        INSERT INTO app.ingestion_jobs (note_id, user_id, s3_key, mime_type, status)
        VALUES (${noteId}::uuid, ${userId}::uuid, ${sourceKey}, ${mimeType}, 'pending')
        ON CONFLICT DO NOTHING
      `;
      return false;
    });
    if (alreadyQueued) return;
    try {
      // the ZIP job owns file creation; extraction continues as a durable note job
      await submitMarkerJob({
        sourceKey,
        sourceBytes: buffer.length,
        noteId,
        userId,
        filename,
        mimeType,
        parentFolderId,
      });
    } catch (error) {
      await sql`
        UPDATE app.ingestion_jobs
        SET status = 'failed', error = 'Could not queue document extraction', updated_at = NOW()
        WHERE note_id = ${noteId}::uuid AND user_id = ${userId}::uuid
          AND status = 'pending'
      `;
      throw error;
    }
    return;
  }

  let rawText;
  let chunks;
  let markerImages: Record<string, string> = {};
  let markerMetadata = null;
  let pageRange: string | null = null;

  if (isText) {
    rawText = decodeTextFile(buffer);
    chunks = chunkText(rawText);
  } else {
    const marker = await extractWithMarker(buffer, filename ?? "document.pdf");
    rawText = marker.text;
    chunks = marker.chunks;
    markerImages = marker.images ?? {};
    markerMetadata = marker.metadata ?? null;
    pageRange = marker.pageRange;
  }

  if (mimeType) reportNoText({ text: rawText, source: isText ? "text" : "marker", mimeType, noteId, jobId: opts.claim.jobId });
  // coverage record so page-limited marker runs stay visible on the note
  const extractionCoverage = JSON.stringify({
    source: isText ? "text" : "marker",
    page_range: pageRange,
    partial: Boolean(pageRange),
    extracted_at: new Date().toISOString(),
  });

  if (isText) {
    return indexImportedNote(noteId, userId, rawText, rawText, extractionCoverage, chunks);
  }

  // Binary docs create an extracted .md companion; PDFs share a named bundle.
  const mdTitle = filename.replace(/\.[^.]+$/, "") + ".md";
  const markdownParentFolderId =
    mimeType === "application/pdf"
      ? await moveNoteToExtractionBundle(userId, noteId, filename)
      : parentFolderId;
  const companion = await ensureCompanionNote(
    userId,
    noteId,
    mdTitle,
    markdownParentFolderId,
    rawText,
    opts.claim,
  );
  if (!companion) return;
  const mdNoteId = companion.noteId;
  const storage = getStorageProvider();
  if (!(await isActiveNote(userId, mdNoteId))) return;
  const markerAssets = await persistMarkerAssetsForNote({
    storage,
    userId,
    noteId: mdNoteId,
    markdown: rawText,
    images: markerImages,
    metadata: markerMetadata,
  });
  if (!(await isActiveNote(userId, mdNoteId))) {
    // Clear Vault/Trash may win while Marker assets are being persisted. The
    // permanent cleanup may have run before these late writes, so remove this
    // known note namespace immediately instead of leaving untracked objects.
    await storage.deletePrefix(markerAssetPrefix(userId, mdNoteId)).catch(
      (cleanupError) => {
        logger.warn("vault import marker asset cleanup failed", { error: cleanupError });
      },
    );
    return;
  }
  await indexImportedNote(mdNoteId, userId, companion.content, markerAssets.markdown, extractionCoverage, chunks);
}

async function indexImportedNote(
  noteId: string,
  userId: string,
  original: string,
  content: string,
  coverage: string,
  chunks: string[],
): Promise<void> {
  // the note is editable while assets and embeddings are being prepared
  const [note] = await sql<{ updated_at: string }[]>`
    UPDATE app.notes
    SET content = ${content}, extraction_coverage = ${coverage}::text::jsonb,
        extracted_text = NULL, reindex_requested_at = NOW(), updated_at = NOW()
    WHERE note_id = ${noteId}::uuid
      AND user_id = ${userId}::uuid
      AND deleted_at IS NULL
      AND content = ${original}
    RETURNING updated_at::text AS updated_at
  `;
  if (!note) return;
  try {
    await replaceNoteEmbeddings(noteId, userId, chunks, note.updated_at);
  } catch (error) {
    if (error instanceof NoteChangedDuringIndexError) return;
    // the file is imported, and reindex_requested_at is still set, so the
    // reindex poll finishes this without the user importing it again
    logger.warn("vault import indexing deferred", { noteId, error });
    return;
  }
  await sql`
    UPDATE app.notes
    SET extracted_text = ${stripMarkdown(content)}, reindex_requested_at = NULL
    WHERE note_id = ${noteId}::uuid
      AND user_id = ${userId}::uuid
      AND deleted_at IS NULL
      AND updated_at = ${note.updated_at}::text::timestamptz
  `;
}

interface VaultImportMessage {
  jobId: string;
  userId: string;
  s3Key: string;
}

function requireVaultImportMessage(msg: Record<string, unknown>): VaultImportMessage {
  const { jobId, userId, s3Key } = msg;
  if (
    typeof jobId !== "string" ||
    typeof userId !== "string" ||
    typeof s3Key !== "string"
  ) {
    throw new Error("Invalid vault import message");
  }
  return { jobId, userId, s3Key };
}

const CANCEL_CHECK_MS = 10_000;

/**
 * A file that is left out can be gigabytes and still has to be read past, so
 * the job reports in and looks for a cancel by the clock as well as per file.
 */
function checkingIn(isCancelled: () => boolean, checkIn: () => Promise<void>): () => boolean {
  let next = Date.now() + CANCEL_CHECK_MS;
  return () => {
    if (Date.now() >= next) {
      next = Date.now() + CANCEL_CHECK_MS;
      checkIn().catch((error: unknown) => logger.warn("vault import heartbeat failed", { error }));
    }
    return isCancelled();
  };
}

async function streamAndProcessZip(
  s3Key: string,
  processEntry: (entryPath: string, buffer: Buffer, entry: VaultArchiveEntry) => Promise<void>,
  isCancelled: () => boolean,
): ReturnType<typeof processVaultZipStream> {
  const storage = getStorageProvider();
  const { contentLength } = (await storage.getObjectMeta(s3Key)) ?? {};
  if (contentLength === undefined) throw new Error("Vault archive size is unavailable");
  return processVaultZipStream({
    size: contentLength,
    openRange: async (start, endExclusive) => (
      await storage.getObjectStream(s3Key, { start, endExclusive })
    ).body,
  }, processEntry, {}, isCancelled);
}

async function confirmedPlan(jobId: string): Promise<Map<number, PlannedFile> | null> {
  const [row] = await sql<{ plan: unknown }[]>`
    SELECT plan FROM app.vault_import_plans
    WHERE job_id = ${jobId}::uuid AND confirmed_at IS NOT NULL
  `;
  return row ? new Map(importPlanSchema.parse(row.plan).files.map((file) => [file.index, file])) : null;
}

/** Works out what the import would do and leaves the job waiting for the user. Adds nothing. */
async function previewImport(userId: string, s3Key: string, claim: VaultImportClaim): Promise<void> {
  const scanned: ScannedFile[] = [];
  let archive = "";
  let stopped = false;
  const checkIn = async () => {
    const state = await heartbeatVaultJob(claim.jobId, userId, scanned.length, claim.token);
    if (state === "cancel-requested") await markVaultJobCancelled(claim.jobId, 0, claim.token);
    if (state !== "active") stopped = true;
  };
  const result = await streamAndProcessZip(
    s3Key,
    async (entryPath, buffer, entry) => {
      archive = entry.archive;
      const text = getMimeType(entryPath)?.startsWith("text/") ? decodeTextFile(buffer) : null;
      scanned.push(scanFile(entry.index, entryPath, buffer, text));
      await checkIn();
    },
    checkingIn(() => stopped, checkIn),
  ).catch((error: unknown) => {
    if (stopped) return null;
    throw error;
  });
  if (stopped || !result) return;
  const { refused, tooLarge } = result;

  scanned.sort((a, b) => a.index - b.index);
  const files = planImport(scanned, await loadVaultContents(userId, archive, scanned));
  const ready = await sql.begin(async (tx: postgres.TransactionSql) => {
    const [job] = await tx`
      UPDATE app.canvas_import_jobs
      SET status = 'ready', claim_token = NULL, processed_files = 0,
          error_message = ${refused.count > 0 ? refusedEntriesMessage(refused) : null}, updated_at = NOW()
      WHERE id = ${claim.jobId}::uuid AND status = 'processing' AND claim_token = ${claim.token}::uuid
        AND cancel_requested_at IS NULL
      RETURNING id
    `;
    if (!job) return false;
    await tx`
      INSERT INTO app.vault_import_plans (job_id, plan)
      VALUES (${claim.jobId}::uuid, ${JSON.stringify({ files, tooLarge })}::text::jsonb)
      ON CONFLICT (job_id) DO UPDATE SET plan = EXCLUDED.plan
    `;
    await tx`
      UPDATE app.vault_artifacts SET expires_at = NOW() + INTERVAL '24 hours'
      WHERE job_id = ${claim.jobId}::uuid AND kind = 'upload'
    `;
    return true;
  });
  if (!ready) {
    await markVaultJobCancelled(claim.jobId, 0, claim.token);
    return;
  }
  logger.info("vault import preview ready");
}

async function seedQuizFromImport(userId: string, jobId: string): Promise<void> {
  const chunks = await sql<Array<{ id: string }>>`
    SELECT c.id FROM app.chunks c
    WHERE c.user_id = ${userId}::uuid
      AND c.created_at >= (
        SELECT started_at FROM app.canvas_import_jobs
        WHERE id = ${jobId}::uuid AND user_id = ${userId}::uuid
      )
    ORDER BY c.created_at DESC
    LIMIT ${QUIZ_SEED_CHUNK_SAMPLE}
  `;
  const chunkIds = chunks.map((row) => row.id);
  if (chunkIds.length === 0) return;
  const { seedQuestionsAfterImport } = await import("../quiz/generate-background.ts");
  await seedQuestionsAfterImport(userId, chunkIds, 5);
  logger.info("vault import quiz seed completed");
}

export async function processVaultImport(msg: Record<string, unknown>): Promise<void> {
  const { jobId, userId, s3Key } = requireVaultImportMessage(msg);
  logger.info("vault import started");
  let cancelled = false;
  const claim: VaultImportClaim = { jobId, token: uuidv4() };

  try {
    // Claim a queued job, or take over a redelivered one whose worker died.
    // A stale delivery must never revive a Clear Vault-cancelled job. A
    // processing job without a token predates the entry ledger, so resuming it
    // would duplicate every note.
    const [claimed] = await sql`
      UPDATE app.canvas_import_jobs
      SET status = 'processing', claim_token = ${claim.token}::uuid,
          started_at = COALESCE(started_at, NOW()), updated_at = NOW()
      WHERE id = ${jobId}::uuid
        AND user_id = ${userId}::uuid
        AND type = 'vault-import'
        AND input_s3_key = ${s3Key}
        AND (status = 'queued' OR (status = 'processing' AND claim_token IS NOT NULL))
        AND cancel_requested_at IS NULL
      RETURNING id
    `;
    if (!claimed) {
      logger.info("vault import skipped: claimed, cancelled or missing");
      return;
    }

    const plan = await confirmedPlan(jobId);
    if (!plan) return await previewImport(userId, s3Key, claim);

    const storage = getStorageProvider();
    const folderCache = new Map<string, string>();
    let totalFiles = 0;
    let addedFiles = 0;
    let failedFiles = 0;
    let archive: string | null = null;

    const stopIfNoLongerActive = async () => {
      const state = await heartbeatVaultJob(jobId, userId, totalFiles, claim.token);
      if (state === "active" || cancelled) return;
      cancelled = true;
      if (state === "cancel-requested") {
        await markVaultJobCancelled(jobId, totalFiles, claim.token);
      }
      logger.info("vault import stopped");
    };

    logger.info("vault import streaming archive");

    const { files: totalEntries, refused, tooLarge } = await streamAndProcessZip(
      s3Key,
      async (entryPath, buffer, entry) => {
        archive = entry.archive;
        if (cancelled) return;
        const filename = entryPath.slice(entryPath.lastIndexOf("/") + 1);

        // the upload can be replaced while its link is valid, so the path must match too
        const listed = plan.get(entry.index);
        const planned = listed?.path === entryPath ? listed : undefined;
        if (planned?.action === "skip") {
          totalFiles++;
          return stopIfNoLongerActive();
        }
        const title = planned?.title ?? filename;

        let uploadedFileKey: string | null = null;
        try {
          const mimeType = getMimeType(filename);
          const contentType = mimeType || "application/octet-stream";

          let published = await sql.begin((tx) => findPublishedEntry(tx, userId, entry));
          if (published && !published.finished) {
            // a run that commits but loses the reply deletes the object as unowned
            await storage.putObject(published.s3Key, buffer, { contentType });
          }
          if (!published) {
            const parentId = planned?.parentId ?? await ensureFolderPath(
              userId,
              entryPath,
              folderCache,
              claim,
            );
            const s3FileKey = vaultSourceObjectKey(userId, jobId, filename);
            uploadedFileKey = s3FileKey;
            published = await persistVaultSourceFile({
              storage,
              userId,
              title,
              parentId,
              s3Key: s3FileKey,
              content: mimeType?.startsWith("text/")
                ? decodeTextFile(buffer)
                : "",
              mimeType: contentType,
              buffer,
              claim,
              entry,
              vaultPath: entryPath,
              course: planned?.course ?? null,
            });
          }

          if (!published.finished && isProcessable(filename)) {
            try {
              await processRagPipeline(published.noteId, userId, published.parentId, buffer, {
                filename: title,
                mimeType,
                claim,
                s3Key: published.s3Key,
              });
            } catch (ragErr) {
              failedFiles++;
              logger.error("vault import extraction failed", { error: ragErr });
              await stopIfNoLongerActive();
              return;
            }
          }

          if (!published.finished) await finishEntry(userId, entry);
          totalFiles++;
          addedFiles++;
          logger.info("vault import file imported");
        } catch (err) {
          if (
            err instanceof VaultImportCancelledError ||
            err instanceof VaultTreeParentUnavailableError
          ) {
            // A cooperative cancellation can win after the bytes have been
            // uploaded but before a note owns them. Remove that otherwise
            // unreferenced object immediately; a future Clear Vault has no
            // note row from which to discover it.
            if (uploadedFileKey) {
              await storage.deleteObject(uploadedFileKey).catch((cleanupError) => {
                logger.warn("vault import cancelled object cleanup failed", { error: cleanupError });
              });
            }
            if (err instanceof VaultImportCancelledError) {
              cancelled = true;
            }
            return;
          }
          failedFiles++;
          logger.error("vault import file failed", { error: err });
        }
        // the heartbeat doubles as the cancel poll, so small imports stay cancellable
        await stopIfNoLongerActive();
      },
      checkingIn(() => cancelled, stopIfNoLongerActive),
    );

    await stopIfNoLongerActive();
    if (cancelled) {
      logger.info("vault import cancelled: skipping completion");
      return;
    }

    // the upload can be replaced after the preview, so the report lists what this run left out
    await sql`
      UPDATE app.vault_import_plans
      SET plan = jsonb_set(plan, '{tooLarge}', ${JSON.stringify(tooLarge)}::text::jsonb)
      WHERE job_id = ${jobId}::uuid
    `;

    const refusedMessage = refused.count > 0 ? refusedEntriesMessage(refused) : null;

    // keep the imported notes if a later archive entry fails and mark the job
    // failed. Importing the same archive again finishes the rest (ADR-0001).
    if (failedFiles > 0) {
      throw new VaultUserError(
        `Could not import ${failedFiles} file${failedFiles === 1 ? "" : "s"}. Files processed before the error remain in your vault. Import the same ZIP again to finish the rest.${refusedMessage ? ` ${refusedMessage}` : ""}`,
      );
    }

    // seeded while the job can still be redelivered, so a worker dying here gets another go
    try {
      await seedQuizFromImport(userId, jobId);
    } catch (seedErr) {
      logger.warn("vault import quiz seed failed", { error: seedErr });
    }

    const completed = await sql.begin(async (tx: postgres.TransactionSql) => {
      const [job] = await tx`
        UPDATE app.canvas_import_jobs
        SET status = 'complete', processed_files = ${totalFiles}, expected_total = ${totalEntries},
            error_message = ${refusedMessage}, completed_at = NOW(), updated_at = NOW()
        WHERE id = ${jobId}::uuid AND status = 'processing' AND claim_token = ${claim.token}::uuid
          AND cancel_requested_at IS NULL
        RETURNING id
      `;
      // these only help an unfinished import; vault_import_items recognises the files later
      if (job && archive) {
        await tx`
          DELETE FROM app.vault_import_entries
          WHERE user_id = ${userId}::uuid AND archive_fingerprint = ${archive}
        `;
      }
      return Boolean(job);
    });
    if (!completed) {
      await markVaultJobCancelled(jobId, totalFiles, claim.token);
      logger.info("vault import stopped before completion");
      return;
    }

    try {
      const [user] =
        await sql`SELECT email FROM app.login WHERE user_id = ${userId}::uuid`;
      if (user?.email) {
        await sendVaultImportCompleteEmail(user.email, {
          totalFiles: addedFiles,
          totalFolders: folderCache.size,
          skippedFiles: refused.count + tooLarge.length,
        });
      }
    } catch (emailErr) {
      logger.error("vault import email notification failed", { error: emailErr });
    }

    logger.info("vault import completed");
  } catch (error) {
    if (cancelled) {
      logger.warn("vault import error ignored after cancel", { error });
      return;
    }
    logger.error("vault import failed", { error });
    // only archive problems the user can act on are shown verbatim; internal
    // errors can carry hostnames or SQL details
    await markVaultJobFailed(
      jobId,
      error instanceof VaultUserError
        ? error.message
        : "Import failed. Please try again.",
      claim.token,
    );
    throw error;
  }
}
