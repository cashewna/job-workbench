# Reproducible Benchmark Suite

Zero-external-npm benchmark harness measuring all **7 backend targets** and all **3 frontend production builds** under pinned Nix toolchains, outputting JSON summaries, **6 direction-labeled SVG charts**, and [`results/BENCHMARK_REPORT.md`](results/BENCHMARK_REPORT.md).

---

## Prerequisites

1. **Enter the pinned Nix DevShell** from the repository root (`flake.nix` supplies `node` 26, `bun` 1.4, `openjdk` 27, `graalvm` 25, `rustc`/`cargo`, `k6`, `hyperfine`, `sqlite`, `typst`, and headless `chromium`):
   ```bash
   nix develop
   ```
2. **Build native/compiled backend binaries and production frontend bundles first:**
   ```bash
   # Backends
   (cd backends/ts-hono-app && npm install)
   mvn -f backends/pom.xml -pl core-domain install -DskipTests
   mvn -f backends/pom.xml -pl spring-boot-app,quarkus-app -DskipTests package
   mvn -f backends/pom.xml -pl spring-boot-app -Pnative native:compile -DskipTests
   mvn -f backends/pom.xml -pl quarkus-app -Dnative -DskipTests package
   cargo build --release --manifest-path backends/rust-axum-app/Cargo.toml

   # Frontends
   npm install
   npm run build:frontends
   ```

---

## Running the Full Benchmark Suite

Run from the repository root (ideally while the machine is otherwise idle so CPU throttling and scheduler noise do not skew latency/throughput):

```bash
nix develop --command bash -c "\
  node benchmarks/run-backends.mjs && \
  node benchmarks/run-frontends.mjs && \
  node benchmarks/generate-report.mjs"
```

### Generated Outputs
- [`results/BENCHMARK_REPORT.md`](results/BENCHMARK_REPORT.md): Environment metadata, methodology, comparison tables, embedded charts, and **"Which Stack Should You Choose?"** guide
- [`results/backends-summary.json`](results/backends-summary.json): Machine-readable summary across all backend targets & dataset sizes
- [`results/frontends-summary.json`](results/frontends-summary.json): Bundle byte counts & Playwright Chromium telemetry
- [`results/charts/`](results/charts):
  - `backend-cold-start.svg` `(↓ Lower is better)`
  - `backend-memory-rss.svg` `(↓ Lower is better)`
  - `backend-throughput-2000.svg` `(↑ Higher is better)`
  - `backend-latency-p95-2000.svg` `(↓ Lower is better)`
  - `frontend-bundle-gzip.svg` `(↓ Lower is better)`
  - `frontend-runtime-metrics.svg` `(↓ Lower is better)`

---

## Script CLI Options

### `benchmarks/run-backends.mjs`

```bash
node benchmarks/run-backends.mjs [--targets csv] [--sizes 500,2000] [--cold-runs 5] [--k6-duration 10s] [--out path]
```

- `--targets`: Comma-separated subset of `node-hono,bun-hono,spring-boot-jvm,spring-boot-native,quarkus-jvm,quarkus-native,rust-axum` (default: all 7)
- `--sizes`: Deterministic seeded SQLite row counts (default: `500,2000`)
- `--cold-runs`: Number of cold spawns per backend for startup & idle `VmRSS` median (default: `5`)
- `--k6-duration`: Steady load window per k6 scenario (`jobsRead`, `scoreCpu`, `triageWrite`; default: `10s`)
- `--out`: Output JSON path (default: `benchmarks/results/backends-summary.json`)

### `benchmarks/run-frontends.mjs`

```bash
node benchmarks/run-frontends.mjs [--frontends react,solid,angular] [--runs 5] [--out path]
```

- `--frontends`: Comma-separated subset of `react,solid,angular` (default: all 3)
- `--runs`: Cold headless Chromium runs per frontend against a fixed local `node-hono` 500-row API (default: `5`)
- `--out`: Output JSON path (default: `benchmarks/results/frontends-summary.json`)

### `benchmarks/generate-report.mjs`

Reads `benchmarks/results/backends-summary.json` and `benchmarks/results/frontends-summary.json`, writes all 6 SVGs into `benchmarks/results/charts/`, and regenerates `benchmarks/results/BENCHMARK_REPORT.md` deterministically with zero re-execution.
