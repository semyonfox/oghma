#!/usr/bin/env node
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
let threshold = 5;
let failOnRegression = false;
const positional = [];

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--threshold" && args[i + 1]) {
    threshold = Number(args[++i]);
  } else if (args[i] === "--fail-on-regression") {
    failOnRegression = true;
  } else if (args[i] === "-h" || args[i] === "--help") {
    console.log(
      "Usage: compare.sh <baseline.json> <candidate.json> [--threshold <pct>] [--fail-on-regression]\n\n" +
        "Options:\n" +
        "  --threshold <pct>      Regression threshold percentage (default: 5)\n" +
        "  --fail-on-regression   Exit non-zero if any gated metric regresses beyond threshold\n",
    );
    process.exit(0);
  } else {
    positional.push(args[i]);
  }
}

if (positional.length !== 2 || !Number.isFinite(threshold) || threshold < 0) {
  console.error(
    "Usage: compare.sh <baseline.json> <candidate.json> [--threshold <pct>] [--fail-on-regression]",
  );
  process.exit(2);
}

const base = JSON.parse(readFileSync(positional[0], "utf8"));
const cand = JSON.parse(readFileSync(positional[1], "utf8"));

const SKIP_REGRESSION_KEYS = new Set([
  "status",
  "available",
  "n",
  "total_notes",
  "js_chunk_count",
  "css_file_count",
]);

const HIGHER_IS_BETTER_RE =
  /(?:_per_sec|ops_s|rps|qps|throughput|hit_rate|hit_ratio|cache_hit_pct|score)$/i;

const NOISY_LATENCY_KEYS = new Set(["p50_ms", "p95_ms", "max_ms", "mean_ms"]);

function normalizeMetrics(map) {
  const out = { ...(map || {}) };
  if (typeof out.median_ms === "number" && typeof out.p50_ms !== "number") {
    out.p50_ms = out.median_ms;
    delete out.median_ms;
  }
  return out;
}

function getHostMeta(run) {
  if (run.host && typeof run.host === "object") {
    return {
      cores: Number(run.host.cores) || 0,
      loadStart: Number(run.host.load1_start),
      loadEnd: Number(run.host.load1_end),
    };
  }
  if (run.machine && typeof run.machine === "object") {
    return {
      cores: Number(run.machine.cpus) || 0,
      loadStart: Number(run.machine.load1),
      loadEnd: Number(run.machine.load1),
    };
  }
  return null;
}

function isRunLoaded(run) {
  const meta = getHostMeta(run);
  if (!meta || meta.cores <= 0) return false;
  return (
    (Number.isFinite(meta.loadStart) && meta.loadStart > meta.cores) ||
    (Number.isFinite(meta.loadEnd) && meta.loadEnd > meta.cores)
  );
}

function runInfo(run) {
  const parts = [];
  if (run.branch) parts.push(run.branch);
  if (run.dirty) parts.push("dirty");
  const label = run.tag || (run.variant && run.variant !== "default" ? run.variant : "");
  if (label) parts.push(`tag=${label}`);
  if (run.timestamp) parts.push(run.timestamp);
  const host = getHostMeta(run);
  if (host) {
    const loadText =
      Number.isFinite(host.loadStart) && Number.isFinite(host.loadEnd) && host.loadStart !== host.loadEnd
        ? `load ${host.loadStart}->${host.loadEnd}/${host.cores} cpus`
        : `load ${host.loadStart}/${host.cores} cpus`;
    parts.push(loadText);
  } else {
    parts.push("load not recorded");
  }
  if (run.buildStale) parts.push("stale .next build");
  return `${run.commit?.slice(0, 8) || "unknown"} (${parts.join(", ")})`;
}

const loaded = isRunLoaded(base) || isRunLoaded(cand);

console.log(`Baseline : ${runInfo(base)}`);
console.log(`Candidate: ${runInfo(cand)}`);
if (loaded) {
  console.log(
    "WARNING  : Host load exceeded CPU cores during one or both runs; auto-gating latency scenarios on min_ms (load-independent metrics stay gated).",
  );
}
console.log("");

const baseScenarios = base.scenarios || {};
const candScenarios = cand.scenarios || {};
const allScenarios = [
  ...new Set([...Object.keys(baseScenarios), ...Object.keys(candScenarios)]),
].sort();

const rows = [];
let regressions = 0;

for (const scenario of allScenarios) {
  const bMap = normalizeMetrics(baseScenarios[scenario]);
  const cMap = normalizeMetrics(candScenarios[scenario]);
  const hasMinMs = typeof bMap.min_ms === "number" && typeof cMap.min_ms === "number";
  const metrics = [...new Set([...Object.keys(bMap), ...Object.keys(cMap)])];

  for (const metric of metrics) {
    const bv = bMap[metric];
    const cv = cMap[metric];
    if (typeof bv !== "number" && typeof cv !== "number") continue;

    const bStr = typeof bv === "number" ? String(bv) : "-";
    const cStr = typeof cv === "number" ? String(cv) : "-";
    let deltaStr = "-";
    let pctStr = "-";
    let note = "";

    if (typeof bv === "number" && typeof cv === "number") {
      const diff = cv - bv;
      deltaStr = (diff >= 0 ? "+" : "") + Number(diff.toFixed(3));
      if (bv !== 0) {
        const pct = (diff / Math.abs(bv)) * 100;
        pctStr = (pct >= 0 ? "+" : "") + pct.toFixed(1) + "%";

        if (!SKIP_REGRESSION_KEYS.has(metric)) {
          const higherIsBetter = HIGHER_IS_BETTER_RE.test(metric);
          const regressed = higherIsBetter ? pct < -threshold : pct > threshold;
          const improved = higherIsBetter ? pct > threshold : pct < -threshold;
          const noisyUnderLoad = loaded && hasMinMs && NOISY_LATENCY_KEYS.has(metric);

          if (noisyUnderLoad) {
            note = regressed ? "noisy (use min_ms)" : "";
          } else if (regressed) {
            note = "REGRESSION";
            regressions++;
          } else if (improved) {
            note = "IMPROVED";
          }
        }
      }
    }

    rows.push([scenario, metric, bStr, cStr, deltaStr, pctStr, note]);
  }
}

const headers = ["Scenario", "Metric", "Baseline", "Candidate", "Delta", "Delta %", "Note"];
const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));

const fmt = (cols) => cols.map((c, i) => c.padEnd(widths[i])).join("  ");
console.log(fmt(headers));
console.log(widths.map((w) => "-".repeat(w)).join("  "));
for (const row of rows) {
  console.log(fmt(row));
}

if (regressions > 0) {
  const msg = `\n${regressions} gated metric(s) regressed beyond ${threshold}% threshold.`;
  if (failOnRegression) {
    console.error(msg);
    process.exit(1);
  }
  console.log(`${msg} (pass --fail-on-regression to fail exit code)`);
}
