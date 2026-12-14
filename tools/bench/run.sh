#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$ROOT_DIR"

OUT_FILE=""
BASE_URL=""
TAG=""
DO_BUILD=0
SKIP_DB=0
SKIP_API=0
SKIP_STARTUP=0
SKIP_BUNDLE=0
ITERATIONS="${BENCH_ITERATIONS:-10}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT_FILE="$2"; shift 2 ;;
    --base-url) BASE_URL="$2"; shift 2 ;;
    --tag|--variant) TAG="$2"; shift 2 ;;
    --build) DO_BUILD=1; shift ;;
    --skip-db) SKIP_DB=1; shift ;;
    --skip-api) SKIP_API=1; shift ;;
    --skip-startup) SKIP_STARTUP=1; shift ;;
    --skip-bundle) SKIP_BUNDLE=1; shift ;;
    --iterations) ITERATIONS="$2"; shift 2 ;;
    -h|--help)
      cat <<'EOF'
Usage: tools/bench/run.sh [options]

Options:
  --out <path>        Output JSON path (default: tools/bench/results/bench-<ts>-<sha>.json)
  --tag <name>        Variant/tag label stored in JSON metadata (alias: --variant)
  --base-url <url>    Target an already-running server instead of starting a temporary next start
  --build             Run `npm run build` before measuring bundle and API routes
  --iterations <n>    Warm iterations for API/DB benchmarks (default: 10)
  --skip-db           Skip PostgreSQL query benchmarks
  --skip-api          Skip API route and SSR page benchmarks
  --skip-startup      Skip cold module import benchmarks
  --skip-bundle       Skip .next/static bundle size analysis
EOF
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

COMMIT="$(git rev-parse HEAD 2>/dev/null || echo unknown)"
COMMIT_SHORT="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)"
DIRTY=0
if [[ -n "$(git status --porcelain 2>/dev/null || true)" ]]; then
  DIRTY=1
fi
TIMESTAMP="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
STAMP_FILE="$(date -u +"%Y%m%dT%H%M%SZ")"
KERNEL="$(uname -sr 2>/dev/null || echo unknown)"
CORES="$(nproc 2>/dev/null || echo 1)"

if [[ -z "$OUT_FILE" ]]; then
  mkdir -p "$SCRIPT_DIR/results"
  TAG_SUFFIX=""
  if [[ -n "$TAG" ]]; then
    SAFE_TAG="$(printf '%s' "$TAG" | tr -cs 'A-Za-z0-9._-' '-')"
    TAG_SUFFIX="-${SAFE_TAG}"
  fi
  OUT_FILE="$SCRIPT_DIR/results/bench-${STAMP_FILE}-${COMMIT_SHORT}${TAG_SUFFIX}.json"
else
  mkdir -p "$(dirname "$OUT_FILE")"
fi

TMP_DIR="$(mktemp -d)"
SERVER_PID=""
cleanup() {
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    pkill -TERM -P "$SERVER_PID" 2>/dev/null || true
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

if [[ "$DO_BUILD" -eq 1 ]] || { [[ "$SKIP_BUNDLE" -eq 0 || "$SKIP_API" -eq 0 ]] && [[ ! -f ".next/BUILD_ID" ]]; }; then
  echo "[bench] Building production bundle..." >&2
  npm run build >&2
fi

BUILD_STALE=0
if [[ -f ".next/BUILD_ID" ]] && [[ "$(stat -c %Y .next/BUILD_ID)" -lt "$(git log -1 --format=%ct 2>/dev/null || echo 0)" ]]; then
  BUILD_STALE=1
  echo "[bench] Warning: .next build is older than HEAD, pass --build to measure current code" >&2
fi

LOAD1_START="$(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo 0)"
if awk -v l="$LOAD1_START" -v c="$CORES" 'BEGIN { exit !(l > c) }'; then
  echo "[bench] Warning: 1-minute load ${LOAD1_START} is above ${CORES} cores, timings will be noisy" >&2
fi

echo "{}" > "$TMP_DIR/startup.json"
echo "{}" > "$TMP_DIR/bundle.json"
echo "{}" > "$TMP_DIR/api.json"
echo "{}" > "$TMP_DIR/db.json"
echo "{}" > "$TMP_DIR/server.json"

if [[ "$SKIP_STARTUP" -eq 0 ]]; then
  echo "[bench] Running cold import benchmarks..." >&2
  node "$SCRIPT_DIR/lib/bench-startup.mjs" > "$TMP_DIR/startup.json"
fi

if [[ "$SKIP_BUNDLE" -eq 0 ]]; then
  echo "[bench] Analyzing .next/static bundle sizes..." >&2
  node "$SCRIPT_DIR/lib/bench-bundle.mjs" > "$TMP_DIR/bundle.json"
fi

if [[ "$SKIP_API" -eq 0 ]]; then
  if [[ -z "$BASE_URL" ]]; then
    BENCH_PORT="$(node -e '
      const net = require("node:net");
      const s = net.createServer();
      s.listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); });
    ')"
    BASE_URL="http://127.0.0.1:${BENCH_PORT}"
    echo "[bench] Starting temporary next start on ${BASE_URL}..." >&2
    START_NS="$(date +%s%N)"
    ./node_modules/.bin/next start -H 127.0.0.1 -p "$BENCH_PORT" > "$TMP_DIR/next-server.log" 2>&1 &
    SERVER_PID=$!

    READY=0
    for _ in $(seq 1 180); do
      if curl -fsS "${BASE_URL}/api/health" >/dev/null 2>&1 || curl -s -o /dev/null "${BASE_URL}/" 2>/dev/null; then
        READY=1
        break
      fi
      sleep 0.5
    done
    END_NS="$(date +%s%N)"
    READY_MS="$(node -e "console.log(((BigInt('${END_NS}') - BigInt('${START_NS}')) / 1000000n).toString())")"
    if [[ "$READY" -eq 1 ]]; then
      echo "{\"startup.next_server\": {\"ready_ms\": ${READY_MS}}}" > "$TMP_DIR/server.json"
    else
      echo "[bench] Warning: temporary next start did not become ready in time." >&2
      echo "{\"startup.next_server\": {\"available\": 0}}" > "$TMP_DIR/server.json"
    fi
  fi

  echo "[bench] Benchmarking API routes & SSR pages against ${BASE_URL}..." >&2
  BENCH_BASE_URL="$BASE_URL" BENCH_ITERATIONS="$ITERATIONS" BENCH_SERVER_PID="$SERVER_PID" \
    node "$SCRIPT_DIR/lib/bench-api.mjs" > "$TMP_DIR/api.json"
fi

if [[ "$SKIP_DB" -eq 0 ]]; then
  echo "[bench] Running read-only PostgreSQL query benchmarks..." >&2
  BENCH_DB_ITERATIONS="$ITERATIONS" \
    node "$SCRIPT_DIR/lib/bench-db.mjs" > "$TMP_DIR/db.json"
fi

LOAD1_END="$(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo 0)"

node -e '
  const fs = require("node:fs");
  const [
    tmpDir,
    outFile,
    commit,
    commitShort,
    branch,
    dirty,
    tag,
    timestamp,
    cores,
    load1Start,
    load1End,
    kernel,
    buildStale,
  ] = process.argv.slice(1);
  const parts = ["startup.json", "server.json", "bundle.json", "api.json", "db.json"];
  const scenarios = {};
  for (const p of parts) {
    const data = JSON.parse(fs.readFileSync(`${tmpDir}/${p}`, "utf8"));
    Object.assign(scenarios, data);
  }
  const result = {
    commit,
    commitShort,
    branch,
    dirty: dirty === "1",
    variant: tag || "default",
    tag: tag || null,
    timestamp,
    host: {
      cores: Number(cores),
      load1_start: Number(load1Start),
      load1_end: Number(load1End),
      kernel,
      runtime: `node ${process.version}`,
    },
    buildStale: buildStale === "1",
    scenarios,
  };
  fs.writeFileSync(outFile, JSON.stringify(result, null, 2) + "\n");
' "$TMP_DIR" "$OUT_FILE" "$COMMIT" "$COMMIT_SHORT" "$BRANCH" "$DIRTY" "$TAG" "$TIMESTAMP" "$CORES" "$LOAD1_START" "$LOAD1_END" "$KERNEL" "$BUILD_STALE"

echo "[bench] Wrote results to ${OUT_FILE}" >&2
cat "$OUT_FILE"
