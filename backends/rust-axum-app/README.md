# Rust + Axum Backend (`rust-axum`)

Native Rust implementation (`job-workbench-rust`) of the `job-workbench` [OpenAPI 3.1 contract](../../contracts/openapi.yaml), built with **Axum 0.8**, **Tokio**, and **rusqlite** (`bundled` SQLite 3, `WAL` + `foreign_keys=ON`). Embeds [`profiles/example/profile.json`](../../profiles/example/profile.json) and SQLite migrations at compile time via `include_str!` while supporting runtime externalization via `WORKBENCH_PROFILE_DIR`.

---

## Building

Run from the repository root (or inside `backends/rust-axum-app`) inside `nix develop`:

```bash
# Debug build
cargo build --manifest-path backends/rust-axum-app/Cargo.toml

# Optimized release binary (`lto = "thin"`, `codegen-units = 1`, `strip = true`)
cargo build --release --manifest-path backends/rust-axum-app/Cargo.toml
# Produces backends/rust-axum-app/target/release/job-workbench-rust (8.66 MiB)
```

---

## Running Locally

```bash
WORKBENCH_PORT=4325 \
WORKBENCH_DATA_DIR=/tmp/jw-data \
WORKBENCH_DB_PATH=/tmp/workbench.db \
WORKBENCH_PROFILE_DIR=./profiles/example \
  ./backends/rust-axum-app/target/release/job-workbench-rust
```

Or run directly via Cargo during development:

```bash
WORKBENCH_DB_PATH=/tmp/workbench.db \
  cargo run --manifest-path backends/rust-axum-app/Cargo.toml
```

---

## Configuration Environment Variables

Mapped in [`src/config.rs`](src/config.rs):

| Variable | Default | Purpose |
|---|---|---|
| `WORKBENCH_HOST` | `127.0.0.1` | TCP bind address |
| `WORKBENCH_PORT` | `4325` | HTTP listen port |
| `WORKBENCH_DATA_DIR` | `./data` | Root directory for uploaded evidence & generated Effort PDFs |
| `WORKBENCH_DB_PATH` | `./data/workbench.db` | SQLite database file path (WAL mode, `foreign_keys=ON`) |
| `WORKBENCH_PROFILE_DIR` | unset (embedded `profiles/example/profile.json`) | External directory containing `profile.json` + optional `resumes/*.pdf` |
| `WORKBENCH_SEEK_BASE_URL` | `https://au.seek.com/api/jobsearch/v5/search` | Override SEEK API base URL |
| `WORKBENCH_TODAY` | local system date (`YYYY-MM-DD`) | Override freshness calculation date |
| `WORKBENCH_RUNTIME_NAME` | `rust-axum` | Runtime identifier reported by `/health/ready` |

---

## Verification

```bash
cd backends/rust-axum-app
cargo test
cargo clippy --all-targets -- -D warnings

# Shared OpenAPI contract + scoring-vector parity suite (from repo root)
node ../../tests/contract/run-contract-suite.mjs --target rust-axum
```

---

## Measured Benchmark Snapshot (2,000-Row SQLite DB)

From [`benchmarks/results/BENCHMARK_REPORT.md`](../../benchmarks/results/BENCHMARK_REPORT.md) (`rust-axum` placed **#1 across every backend metric measured**):

| Metric | Measured Value |
|---|---|
| Release Binary Size | **`8.66 MiB`** |
| Cold Start Median | **`6.6 ms`** (min `5.3` / max `7.0 ms`) |
| Idle RSS / Post-2000-Row Load RSS | **`10.1 MiB`** / **`94.4 MiB`** |
| `GET /api/jobs` (2,000 rows, 10 VUs) | **`206.9 rps`** · `p50 47.91 ms` · `p95 52.41 ms` · `0.00%` err |
| `POST /api/jobs/score` (100 jobs, 10 VUs) | **`5863.7 rps`** · `p50 1.57 ms` · `p95 2.18 ms` · `0.00%` err |
| `PATCH /api/jobs/{id}/triage` (4 VUs) | **`12823.2 rps`** · `p50 0.12 ms` · `p95 0.20 ms` · `0.00%` err |
