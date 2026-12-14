#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import postgres from "postgres";

const ROOT = process.cwd();
const ITERATIONS = Math.max(1, Number(process.env.BENCH_DB_ITERATIONS || 8));
const WARMUP = 2;

function resolveDatabaseUrl() {
  if (process.env.BENCH_DATABASE_URL) return process.env.BENCH_DATABASE_URL;
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  for (const envFile of [".env.local", ".env"]) {
    const full = path.join(ROOT, envFile);
    if (!existsSync(full)) continue;
    const line = readFileSync(full, "utf8")
      .split("\n")
      .find((l) => l.startsWith("DATABASE_URL="));
    if (line) {
      return line.slice("DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "");
    }
  }
  return null;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.floor(sorted.length / 2)].toFixed(3));
}

const url = resolveDatabaseUrl();
if (!url) {
  process.stdout.write(
    JSON.stringify({ "db.queries": { available: 0 } }, null, 2) + "\n",
  );
  process.exit(0);
}

const sql = postgres(url, {
  max: 1,
  connect_timeout: 5,
  idle_timeout: 5,
  onnotice: () => {},
  connection: { statement_timeout: 15000 },
});

try {
  const pingSamples = [];
  for (let i = 0; i < WARMUP + ITERATIONS; i++) {
    const t0 = performance.now();
    await sql`SELECT 1`;
    const dt = performance.now() - t0;
    if (i >= WARMUP) pingSamples.push(dt);
  }

  const [sampleUser] = await sql`
    SELECT user_id FROM app.notes WHERE deleted_at IS NULL GROUP BY user_id ORDER BY count(*) DESC LIMIT 1
  `;
  const userId = sampleUser?.user_id || "00000000-0000-0000-0000-000000000000";

  async function explainMedian(queryFn) {
    const times = [];
    for (let i = 0; i < WARMUP + ITERATIONS; i++) {
      const [row] = await sql.begin("read only", (tx) => queryFn(tx));
      const execMs = row["QUERY PLAN"]?.[0]?.["Execution Time"];
      if (i >= WARMUP && typeof execMs === "number") {
        times.push(execMs);
      }
    }
    return times.length > 0 ? median(times) : -1;
  }

  const recentNotesMs = await explainMedian((tx) => tx`
    EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
    SELECT note_id, title, updated_at
    FROM app.notes
    WHERE user_id = ${userId}::uuid AND deleted_at IS NULL
    ORDER BY updated_at DESC
    LIMIT 20
  `);

  const trgmSearchMs = await explainMedian((tx) => tx`
    EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
    SELECT note_id, title, LEFT(content, 200)
    FROM app.notes
    WHERE user_id = ${userId}::uuid AND deleted_at IS NULL
      AND (title ILIKE '%lecture%' OR content ILIKE '%lecture%')
    ORDER BY CASE WHEN title ILIKE '%lecture%' THEN 0 ELSE 1 END, updated_at DESC
    LIMIT 20
  `);

  const notesCountMs = await explainMedian((tx) => tx`
    EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
    SELECT count(*)::int AS total
    FROM app.notes
    WHERE user_id = ${userId}::uuid AND deleted_at IS NULL
  `);

  const [stats] = await sql`
    SELECT
      (SELECT count(*)::int FROM app.notes WHERE deleted_at IS NULL) AS total_notes,
      pg_table_size('app.notes')::bigint AS notes_table_bytes,
      pg_indexes_size('app.notes')::bigint AS notes_index_bytes
  `;

  const scenarios = {
    "db.queries": {
      available: 1,
      ping_median_ms: median(pingSamples),
      recent_notes_20_exec_ms: recentNotesMs,
      trgm_search_exec_ms: trgmSearchMs,
      notes_count_exec_ms: notesCountMs,
      total_notes: Number(stats.total_notes),
      notes_table_bytes: Number(stats.notes_table_bytes),
      notes_index_bytes: Number(stats.notes_index_bytes),
    },
  };

  process.stdout.write(JSON.stringify(scenarios, null, 2) + "\n");
} catch {
  process.stdout.write(
    JSON.stringify({ "db.queries": { available: 0 } }, null, 2) + "\n",
  );
} finally {
  await sql.end({ timeout: 2 }).catch(() => {});
}
