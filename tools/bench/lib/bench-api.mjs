#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

const BASE_URL = (process.env.BENCH_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const ITERATIONS = Math.max(1, Number(process.env.BENCH_ITERATIONS || 10));
const WARMUP = Math.max(0, Number(process.env.BENCH_WARMUP || 2));
const SERVER_PID = Number(process.env.BENCH_SERVER_PID || 0);

const ENDPOINTS = [
  { name: "api.health", path: "/api/health" },
  { name: "api.notes_unauth", path: "/api/notes" },
  { name: "api.tree_unauth", path: "/api/tree" },
  { name: "api.search_unauth", path: "/api/search?q=test" },
  { name: "page.home", path: "/" },
  { name: "page.login", path: "/login" },
  { name: "page.pricing", path: "/pricing" },
];

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

function mean(values) {
  if (values.length === 0) return 0;
  const total = values.reduce((sum, v) => sum + v, 0);
  return Number((total / values.length).toFixed(2));
}

function collectProcessTreePids(rootPid, seen = new Set()) {
  if (!Number.isInteger(rootPid) || rootPid <= 0 || seen.has(rootPid)) return seen;
  if (!existsSync(`/proc/${rootPid}`)) return seen;
  seen.add(rootPid);
  try {
    const taskDir = `/proc/${rootPid}/task`;
    for (const tid of readdirSync(taskDir)) {
      const childrenFile = `${taskDir}/${tid}/children`;
      if (!existsSync(childrenFile)) continue;
      const raw = readFileSync(childrenFile, "utf8").trim();
      if (!raw) continue;
      for (const token of raw.split(/\s+/)) {
        const childPid = Number(token);
        if (Number.isInteger(childPid) && childPid > 0) {
          collectProcessTreePids(childPid, seen);
        }
      }
    }
  } catch {
  }
  return seen;
}

function readProcessTreeRssMb(rootPid) {
  if (!Number.isInteger(rootPid) || rootPid <= 0) return null;
  const pids = collectProcessTreePids(rootPid);
  if (pids.size === 0) return null;
  let totalKb = 0;
  let found = false;
  for (const pid of pids) {
    try {
      const status = readFileSync(`/proc/${pid}/status`, "utf8");
      const match = status.match(/^VmRSS:\s+(\d+)\s+kB$/m);
      if (match) {
        totalKb += Number(match[1]);
        found = true;
      }
    } catch {
    }
  }
  return found ? Number((totalKb / 1024).toFixed(2)) : null;
}

const idleRssMb = readProcessTreeRssMb(SERVER_PID);
let peakRssMb = idleRssMb;

function samplePeakRss() {
  const current = readProcessTreeRssMb(SERVER_PID);
  if (current !== null && (peakRssMb === null || current > peakRssMb)) {
    peakRssMb = current;
  }
}

async function benchEndpoint(ep) {
  const url = `${BASE_URL}${ep.path}`;
  const latencies = [];
  let status = 0;
  let transferBytes = 0;

  for (let i = 0; i < WARMUP + ITERATIONS; i++) {
    const t0 = performance.now();
    const res = await fetch(url, {
      redirect: "manual",
      headers: { "Accept-Encoding": "gzip, deflate, br" },
    });
    const buf = await res.arrayBuffer();
    const dt = performance.now() - t0;

    status = res.status;
    const cl = Number(res.headers.get("content-length"));
    transferBytes = Number.isFinite(cl) && cl > 0 ? cl : buf.byteLength;

    if (i >= WARMUP) {
      latencies.push(dt);
    }
  }

  samplePeakRss();

  latencies.sort((a, b) => a - b);
  return {
    status,
    min_ms: Number(latencies[0].toFixed(2)),
    p50_ms: percentile(latencies, 50),
    p95_ms: percentile(latencies, 95),
    max_ms: Number(latencies[latencies.length - 1].toFixed(2)),
    mean_ms: mean(latencies),
    n: latencies.length,
    transfer_bytes: transferBytes,
  };
}

const scenarios = {};
for (const ep of ENDPOINTS) {
  try {
    scenarios[ep.name] = await benchEndpoint(ep);
  } catch {
    scenarios[ep.name] = { available: 0 };
  }
}

if (idleRssMb !== null && peakRssMb !== null) {
  scenarios["server.memory"] = {
    server_idle_rss_mb: idleRssMb,
    server_peak_rss_mb: peakRssMb,
  };
}

process.stdout.write(JSON.stringify(scenarios, null, 2) + "\n");
