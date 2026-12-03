import postgres from "postgres";
import { z } from "zod";
import type { APIRequestContext } from "@playwright/test";
import { canvasHost, canvasToken, filename, phrase } from "./fixtures.ts";
import {
  CheckFailure, login, newApi, readJson, requireEnv, runCheck, startLocal, targetURL, waitFor,
} from "./runtime.ts";

const importStatus = z.object({
  latestJob: z.object({ jobId: z.uuid(), status: z.string() }).nullable(),
  issues: z.object({ forbidden: z.number(), error: z.number(), restrictedCourses: z.number().optional() }),
  recentLogs: z.array(z.object({
    filename: z.string(),
    courseId: z.string().nullable(),
    status: z.string(),
    noteId: z.uuid().nullable(),
    treePath: z.array(z.string()),
  })),
});

async function importedNote(
  api: APIRequestContext,
  local: Awaited<ReturnType<typeof startLocal>>,
  userId: string,
  step: (name: string) => void,
) {
  const { courseId, fileId } = local.fixtures;
  step("Canvas permission");
  const connection = await readJson(await api.post("/api/canvas/connect", {
    data: { domain: canvasHost, token: canvasToken },
  }), z.object({ contentImport: z.literal(true), courses: z.array(z.object({ id: z.string() })) }));
  if (!connection.courses.some(({ id }) => id === courseId)) throw new CheckFailure("Fixture course is unavailable");

  step("worker queue");
  const { jobId } = await readJson(
    await api.post("/api/canvas/import", { data: { courseIds: [courseId] } }),
    z.object({ jobId: z.uuid(), queued: z.literal(true) }),
  );
  const sql = postgres(requireEnv("DATABASE_URL"), { max: 1, connect_timeout: 5 });
  let diagnostics = { jobId, apiJob: "unknown", apiFile: "undiscovered", dbJob: "unknown", dbFile: "undiscovered", stored: false, attempts: 0 };
  let lastStage = "worker queue";
  try {
    const noteId = await waitFor(async () => {
      const current = await readJson(await api.get("/api/canvas/status"), importStatus);
      const entry = current.recentLogs.find((row) => row.courseId === courseId && row.filename === filename);
      const [row] = await sql<{
        job_status: string;
        file_status: string | null;
        stored: boolean;
        attempts: number | null;
        error_stage: string | null;
      }[]>`
        SELECT job.status AS job_status, file.status AS file_status,
               file.source_s3_key IS NOT NULL AS stored, file.execution_attempts AS attempts,
               CASE
                 WHEN file.status = 'forbidden' OR file.error_message ~* 'download|403|401'
                   THEN 'Canvas permission'
                 WHEN file.error_message ~* 's3|storage|stored.*source|bucket'
                   THEN 'storage'
                 WHEN file.error_message ~* 'embed'
                   THEN 'embedding'
                 WHEN file.error_message ~* 'qdrant|vector|collection'
                   THEN 'vector index'
                 WHEN file.error_message ~* 'pdf|marker|ocr|extract'
                   THEN 'OCR/extraction'
               END AS error_stage
        FROM app.canvas_import_jobs job
        LEFT JOIN app.canvas_imports file ON file.job_id = job.id AND file.canvas_file_id = ${fileId}::bigint
        WHERE job.id = ${jobId}::uuid AND job.user_id = ${userId}::uuid
      `;
      diagnostics = {
        jobId,
        apiJob: current.latestJob?.jobId === jobId ? current.latestJob.status : "missing",
        apiFile: entry?.status ?? "undiscovered",
        dbJob: row?.job_status ?? "missing",
        dbFile: row?.file_status ?? "undiscovered",
        stored: row?.stored ?? false,
        attempts: row?.attempts ?? 0,
      };

      if (row?.error_stage) throwIfTerminal(row.error_stage);
      else if (current.issues.forbidden || current.issues.restrictedCourses) throwIfTerminal("Canvas permission");
      else if (row?.file_status === "downloading") throwIfTerminal("Canvas download");
      else if (row?.file_status === "processing" && !row.stored) throwIfTerminal("storage");
      else if (row?.file_status === "complete") throwIfTerminal("note publication");
      else if (row?.file_status && ["indexing", "pending_retry"].includes(row.file_status)) {
        throwIfTerminal("OCR/extraction, embedding or vector index");
      } else if (row?.file_status && ["pending_extract", "pending_marker"].includes(row.file_status)) {
        throwIfTerminal("OCR/extraction");
      } else throwIfTerminal("worker queue");

      if (entry?.status === "complete" && entry.noteId && entry.treePath.length &&
          row?.file_status === "complete" && row.job_status === "complete") {
        return entry.noteId;
      }
    });

    step("OCR/extraction and chunk publication");
    const chunks = await sql<{ id: string }[]>`
      SELECT id FROM app.chunks WHERE document_id = ${noteId}::uuid AND user_id = ${userId}::uuid
    `;
    if (!chunks.length) throw new CheckFailure("The complete note has no chunks");
    step("vector index");
    const response = await fetch(
      new URL(`/collections/${encodeURIComponent(requireEnv("QDRANT_COLLECTION"))}/points/count`, requireEnv("QDRANT_URL")),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(5_000),
        body: JSON.stringify({
          exact: true,
          filter: {
            must: [{ has_id: chunks.map(({ id }) => id) }],
            must_not: [{ key: "searchable", match: { value: false } }],
          },
        }),
      },
    );
    const count = z.object({ result: z.object({ count: z.number() }) }).safeParse(await response.json());
    if (!response.ok || !count.success || count.data.result.count !== chunks.length) {
      throw new CheckFailure("The search index is missing published chunks");
    }
    return noteId;
  } catch (error) {
    console.error(`Canvas job status ${JSON.stringify(diagnostics)}`);
    throw error;
  } finally {
    await sql.end({ timeout: 1 });
  }

  function throwIfTerminal(stage: string) {
    stepOnce(stage);
    if (["failed", "cancelled"].includes(diagnostics.dbJob) ||
        ["error", "forbidden", "cancelled"].includes(diagnostics.dbFile)) {
      throw new CheckFailure("Import reached a terminal failure");
    }
  }

  function stepOnce(stage: string) {
    if (stage === lastStage) return;
    lastStage = stage;
    step(stage);
  }
}

await runCheck(async (step) => {
  const remote = targetURL();
  const local = remote ? undefined : await startLocal();
  const baseURL = remote ?? local?.baseURL;
  if (!baseURL) throw new CheckFailure("No launch target");
  const api = await newApi(baseURL);
  try {
    step("test account sign-in");
    const email = requireEnv(remote ? "LAUNCH_EMAIL" : "E2E_SEED_USER_EMAIL");
    const password = requireEnv(remote ? "LAUNCH_PASSWORD" : "E2E_SEED_USER_PASSWORD");
    const userId = await login(api, email, password);
    const query = local ? phrase : requireEnv("LAUNCH_CANVAS_QUERY");
    const noteId = local
      ? await importedNote(api, local, userId, step)
      : z.uuid().parse(requireEnv("LAUNCH_CANVAS_NOTE_ID"));

    step("semantic search");
    const params: Record<string, string> = { q: query, mode: "semantic" };
    if (local) params.course = local.fixtures.courseId;
    const search = await readJson(await api.get("/api/search", { params }), z.object({
      results: z.array(z.object({ note_id: z.uuid(), snippet: z.string(), source: z.string() })),
    }));
    if (!search.results.some((item) => item.note_id === noteId && item.source === "semantic" &&
      item.snippet.toLowerCase().includes(query.toLowerCase()))) {
      throw new CheckFailure("Semantic search did not return the expected note and phrase");
    }

    step("chat retrieval and citation");
    const question = local ? `E2E Canvas retrieval: ${query}` : requireEnv("LAUNCH_CANVAS_QUESTION");
    const answer = await readJson(await api.post("/api/chat", {
      data: { message: question, noteIds: [noteId], useRag: true },
      timeout: 90_000,
    }), z.object({
      reply: z.string(),
      llmAvailable: z.literal(true),
      parts: z.array(z.object({
        type: z.string(), name: z.string().optional(), status: z.string().optional(),
        notes: z.array(z.object({ id: z.uuid() })).optional(),
      })),
    }));
    const retrieved = answer.parts.some((part) => part.type === "tool" && part.name === "getChunks" &&
      part.status === "completed" && part.notes?.some(({ id }) => id === noteId));
    if (!retrieved || !answer.reply.includes(`](/notes/${noteId})`)) {
      throw new CheckFailure("Chat did not retrieve and cite the expected note");
    }
    console.log("PASS Canvas PDF reached search and was cited by chat");
  } finally {
    await Promise.all([api.dispose(), local?.stop()]);
  }
});
