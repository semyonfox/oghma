#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const RUNS = Math.max(1, Number(process.env.BENCH_STARTUP_RUNS || 3));

const TARGETS = [
  { key: "config_ms", file: "src/lib/config.ts" },
  { key: "cache_ms", file: "src/lib/cache.ts" },
  { key: "logger_ms", file: "src/lib/logger.ts" },
  { key: "text_sanitize_ms", file: "src/lib/text-sanitize.ts" },
  { key: "api_errors_ms", file: "src/lib/api-errors.ts" },
  { key: "validate_env_ms", file: "src/lib/validate-env.ts" },
];

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.floor(sorted.length / 2)].toFixed(2));
}

function measureImport(relPath) {
  const abs = path.resolve(ROOT, relPath);
  if (!existsSync(abs)) return null;

  const samples = [];
  const snippet = `
    const t0 = performance.now();
    await import(${JSON.stringify(abs)});
    const dt = performance.now() - t0;
    process.stdout.write(String(dt));
    process.exit(0);
  `;

  for (let i = 0; i < RUNS; i++) {
    try {
      const out = execFileSync(
        process.execPath,
        ["--import", "tsx", "--input-type=module", "-e", snippet],
        {
          cwd: ROOT,
          env: {
            ...process.env,
            NODE_ENV: "production",
            NEXT_PHASE: "phase-production-build",
          },
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 5000,
        },
      )
        .toString("utf8")
        .trim();
      const val = Number(out.split(/\s+/).at(-1));
      if (Number.isFinite(val)) samples.push(val);
    } catch {
      return null;
    }
  }
  return samples.length > 0 ? median(samples) : null;
}

const metrics = {};
for (const target of TARGETS) {
  const ms = measureImport(target.file);
  if (ms !== null) {
    metrics[target.key] = ms;
  }
}

process.stdout.write(JSON.stringify({ "startup.imports": metrics }, null, 2) + "\n");
