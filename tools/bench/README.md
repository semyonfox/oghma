# oghmanotes Dev Benchmark Harness

Dev-only local benchmark suite under `tools/bench/` with zero production runtime, bundle, or Docker image impact (`tools/bench` is excluded in `.dockerignore` and `tools/bench/results/` is gitignored).

## Usage

```bash
# Run full benchmark (cold imports, .next bundle, API/SSR routes + server RSS, read-only DB queries)
./tools/bench/run.sh --tag baseline --out tools/bench/results/baseline.json

# Rebuild .next before measuring
./tools/bench/run.sh --build --tag candidate --out tools/bench/results/candidate.json

# Compare two runs (default threshold: 5%; add --fail-on-regression to exit non-zero on regression)
./tools/bench/compare.sh tools/bench/results/baseline.json tools/bench/results/candidate.json --threshold 5 --fail-on-regression
```

## Output Schema

```json
{
  "commit": "<git-sha>",
  "commitShort": "<short-sha>",
  "branch": "<branch>",
  "dirty": false,
  "variant": "baseline",
  "tag": "baseline",
  "timestamp": "<iso-8601-utc>",
  "host": {
    "cores": 12,
    "load1_start": 1.25,
    "load1_end": 1.4,
    "kernel": "Linux 6.x",
    "runtime": "node v24.x.x"
  },
  "buildStale": false,
  "scenarios": {
    "startup.imports": { "config_ms": 0 },
    "startup.next_server": { "ready_ms": 0 },
    "bundle.static": { "js_gzip_bytes": 0 },
    "server.memory": { "server_idle_rss_mb": 0, "server_peak_rss_mb": 0 },
    "api.health": { "status": 200, "min_ms": 0, "p50_ms": 0, "p95_ms": 0, "max_ms": 0, "mean_ms": 0, "n": 10, "transfer_bytes": 60 },
    "db.queries": { "ping_median_ms": 0, "recent_notes_20_exec_ms": 0 }
  }
}
```
