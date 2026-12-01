# TypeScript + Hono Backend (`node-hono` & `bun-hono`)

Zero-build-step TypeScript implementation of the `job-workbench` [OpenAPI 3.1 contract](../../contracts/openapi.yaml) on **Hono**, sharing one pure-TypeScript domain core (`src/domain/`) across two SQLite runtimes:

- **`node-hono`**: Node.js 26 (`--experimental-strip-types`, built-in `node:sqlite`)
- **`bun-hono`**: Bun 1.4 (`bun:sqlite`)

---

## Prerequisites & Setup

Inside the repository Nix shell (`nix develop` from the repo root):

```bash
cd backends/ts-hono-app
npm install
```

Root scripts (`run-contract-suite.mjs`, `run-e2e-matrix.mjs`, `run-backends.mjs`) assume `backends/ts-hono-app/node_modules` is installed.

---

## Running Locally

### `node-hono` (Node 26 built-in `node:sqlite`)

```bash
cd backends/ts-hono-app
WORKBENCH_PORT=4325 \
WORKBENCH_DATA_DIR=/tmp/jw-data \
WORKBENCH_DB_PATH=/tmp/workbench.db \
WORKBENCH_PROFILE_DIR=../../profiles/example \
  npm run start:node
```

### `bun-hono` (Bun 1.4 `bun:sqlite`)

```bash
cd backends/ts-hono-app
WORKBENCH_PORT=4325 \
WORKBENCH_DATA_DIR=/tmp/jw-data \
WORKBENCH_DB_PATH=/tmp/workbench.db \
WORKBENCH_PROFILE_DIR=../../profiles/example \
  npm run start:bun
```

Both servers run sorted SQLite migrations from `../../db/migrations/` (`V1__init.sql`, `V2__profile_settings.sql`, ...) automatically on startup and expose `GET /health/live` and `GET /health/ready`.

---

## Configuration Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `WORKBENCH_HOST` | `127.0.0.1` | Bind host interface |
| `WORKBENCH_PORT` | `4325` | HTTP listen port |
| `WORKBENCH_DATA_DIR` | `<repo>/data` | Storage root for uploads/evidence & compiled Effort PDFs |
| `WORKBENCH_DB_PATH` | `<WORKBENCH_DATA_DIR>/workbench.db` | SQLite database file path (WAL mode, `foreign_keys=ON`) |
| `WORKBENCH_PROFILE_DIR` | unset (embedded `profiles/example/profile.json`) | External directory with `profile.json` + optional `resumes/*.pdf` |
| `WORKBENCH_SEEK_BASE_URL` | `https://au.seek.com/api/jobsearch/v5/search` | Override SEEK API endpoint (useful in offline test mocks) |
| `WORKBENCH_TODAY` | local system date (`YYYY-MM-DD`) | Fixed reference date for deterministic freshness scoring |
| `WORKBENCH_RUNTIME_NAME` | `node-hono` / `bun-hono` | Runtime identifier reported by `/health/ready` |

---

## Verification

```bash
cd backends/ts-hono-app
npm run typecheck
npm run test:node
npm run test:bun
```

Or run the full OpenAPI contract & scoring-vector suite from the repository root:

```bash
node tests/contract/run-contract-suite.mjs --target node-hono --target bun-hono
```

---

## Measured Benchmark Snapshot (2,000-Row SQLite DB)

From [`benchmarks/results/BENCHMARK_REPORT.md`](../../benchmarks/results/BENCHMARK_REPORT.md):

| Target | Cold Start | Idle RSS | Catalog Read RPS (`p95`) | Score 100-Batch RPS (`p95`) | WAL Write RPS (`p95`) |
|---|---:|---:|---:|---:|---:|
| `bun-hono` | `21.1 ms` | `39.7 MiB` | `46.7 rps` (`379.98 ms`) | `1948.1 rps` (`9.14 ms`) | `11545.1 rps` (`0.28 ms`) |
| `node-hono` | `120.2 ms` | `121.9 MiB` | `34.4 rps` (`524.30 ms`) | `1319.2 rps` (`13.25 ms`) | `5064.0 rps` (`0.92 ms`) |
