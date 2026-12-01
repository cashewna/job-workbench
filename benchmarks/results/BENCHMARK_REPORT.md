# job-workbench Multi-Stack Benchmark Report

Reproducible side-by-side performance evaluation of **7 backend runtimes** and **3 frontend frameworks** implementing the identical `contracts/openapi.yaml` contract, deterministic `scoring-vectors.json` domain logic, and Flyway-managed SQLite WAL schema.

## 1. Test Environment & Pinned Nix Toolchain

| Dimension | Measured Value |
|---|---|
| Captured At (UTC) | `2026-12-01T18:42:08.376Z` |
| OS / Kernel | Linux 7.3.6-cachyos (x64) · `Linux 7.3.6-cachyos` |
| CPU & Cores | AMD Ryzen 7 8845HS w/ Radeon 780M Graphics (16 logical cores) |
| Memory | 14.92 GiB RAM |
| Java / GraalVM | `openjdk 27.0.1.1 2026-11-17` / `native-image 25.0.5.0.3 2026-10-24` |
| Rust / Cargo | `rustc 1.99.1 (58cf8f9c3 2026-10-13) (built from a source tarball)` / `cargo 1.99.0 (5f94df478 2026-08-27)` |
| Node.js / Bun | `v26.13.1` / Bun `1.4.4` |
| Load / Timing / DB / PDF | `k6 v2.4.0 (commit/devel, go1.27.4, linux/amd64)` · `hyperfine 2.0.0` · SQLite `3.54.0 2026-10-09 15:46:58 be8d059e9a49089ab2dce5ed26dd87aaf598fdc5fbe0b107c0dd758464bcalt1 (64-bit)` · `typst 0.15.1 (9dfd3a08)` |
| Browser Engine (Headless) | Chromium `158.0.8127.88` via Playwright |

## 2. Methodology & Fairness Controls

- **Deterministic Datasets:** Seeded via `db/seed/generate_dataset.mjs --seed 42 --today 2026-12-01` at **500 rows and 2000 rows** (`WAL` mode, `foreign_keys=ON`, `busy_timeout=5000`). Each backend run receives an isolated temp database copy.
- **Cold Start & Idle RSS:** Spawned from scratch **5 times** against the 500-row DB; measured wall-clock milliseconds via `performance.now()` polling `GET /health/ready` every 5 ms until HTTP 200, then immediately sampled `VmRSS` from `/proc/<pid>/status`.
- **k6 Load Scenarios (`10s` steady window after warmup):** Every process receives a 25-request warmup (`20 × GET /api/jobs`, `5 × POST /api/jobs/score`) before k6 begins so JVM C2 JIT compiles hot paths.
  - `jobsRead` (10 VUs): `GET /api/jobs?sector=Tech&sort=rating&limit=50` (SQLite catalog read + in-app deterministic scoring & sort).
  - `scoreCpu` (10 VUs): `POST /api/jobs/score` with 100 job payloads (`contracts/fixtures/scoring-vectors.json` × 5; pure CPU/allocation scoring throughput).
  - `triageWrite` (4 VUs): `PATCH /api/jobs/{id}/triage` alternating `Saved` / `Todo` across 100 IDs (SQLite WAL single-writer transaction & pool contention test).
- **SQLite Single-Writer Pool Design:** `spring-boot-app` and `quarkus-app` intentionally constrain their JDBC/Agroal pool to 1 connection (`maximum-pool-size=1`) to eliminate SQLite `SQLITE_BUSY` errors cleanly; `node-hono` (`node:sqlite`) and `bun-hono` (`bun:sqlite`) execute synchronous in-process SQLite calls on the JS event loop.
- **Frontend Production Benchmarks:** Measured gzipped & raw static assets across built `dist/` outputs, followed by **5 cold Chromium browser contexts** (1440×900, cache cleared, post-warmup) backed by a single fixed `node-hono` 500-row API server. Runtime telemetry combines `performance.getEntriesByType`, DOM mutation checks (`requestAnimationFrame`), and CDP `Performance.getMetrics`.

## 3. Backend Footprint: Startup, RSS Memory & Artifact Size

| Target | Artifact Size | Cold Start Median (Min / Max) | Idle RSS | Post-Load RSS (500 / 2000) | Peak VmHWM (500 / 2000) |
|---|---|---:|---:|---:|---:|
| Node 26 + Hono (`node:sqlite`) | 0.15 MiB src (26.56 MiB w/ deps) | **120.2 ms** (115.8 / 124.2) | 121.9 MiB | 276.4 / 304.8 MiB | 325.4 / 342.1 MiB |
| Bun 1.4 + Hono (`bun:sqlite`) | 0.15 MiB src (26.56 MiB w/ deps) | **21.1 ms** (20.5 / 21.9) | 39.7 MiB | 58.6 / 60.4 MiB | 92.6 / 88.6 MiB |
| Spring Boot 4.2.0 (OpenJDK 27 JVM) | 33.56 MiB (fat-jar) | **1726.0 ms** (1696.5 / 1752.0) | 339.6 MiB | 559.7 / 584.2 MiB | 578.7 / 651.2 MiB |
| Spring Boot 4.2.0 (GraalVM CE 25 Native) | 65.81 MiB (native-elf) | **99.2 ms** (96.5 / 109.3) | 84.6 MiB | 85.9 / 124.2 MiB | 128.9 / 233.5 MiB |
| Quarkus 4.0.1 (OpenJDK 27 JVM) | 36.10 MiB (fast-jar-dir) | **969.4 ms** (911.0 / 1111.4) | 213.1 MiB | 511.7 / 511.9 MiB | 517.5 / 590.0 MiB |
| Quarkus 4.0.1 (GraalVM CE 25 Native) | 52.19 MiB (native-elf) | **50.2 ms** (49.9 / 51.5) | 50.0 MiB | 96.1 / 136.7 MiB | 122.4 / 225.1 MiB |
| Rust (Axum + rusqlite) | 8.66 MiB (native-elf) | **6.6 ms** (5.3 / 7.0) | 10.1 MiB | 58.0 / 94.4 MiB | 58.0 / 94.4 MiB |

![Backend Cold Start Time (Lower is better)](./charts/backend-cold-start.svg)

![Backend Memory Footprint (Lower is better)](./charts/backend-memory-rss.svg)

## 4. Backend k6 Throughput & Latency (500-Row SQLite Dataset)

### `GET /api/jobs?sector=Tech&sort=rating&limit=50` (10 VUs)

| Target | RPS | Requests | Err % | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Node 26 + Hono (`node:sqlite`) | **137.8** | 1,388 | 0.00% | 72.20 | 66.81 | 129.27 | 148.72 | 354.50 |
| Bun 1.4 + Hono (`bun:sqlite`) | **195.5** | 1,965 | 0.00% | 50.96 | 46.38 | 92.32 | 98.70 | 103.77 |
| Spring Boot 4.2.0 (OpenJDK 27 JVM) | **221.1** | 2,220 | 0.00% | 45.06 | 42.58 | 62.97 | 77.75 | 102.03 |
| Spring Boot 4.2.0 (GraalVM CE 25 Native) | **117.0** | 1,176 | 0.00% | 85.14 | 83.03 | 110.13 | 120.63 | 134.99 |
| Quarkus 4.0.1 (OpenJDK 27 JVM) | **221.5** | 2,224 | 0.00% | 44.97 | 44.01 | 56.25 | 72.58 | 111.72 |
| Quarkus 4.0.1 (GraalVM CE 25 Native) | **115.9** | 1,165 | 0.00% | 85.98 | 83.37 | 114.00 | 122.64 | 142.94 |
| Rust (Axum + rusqlite) | **789.3** | 7,903 | 0.00% | 12.61 | 12.59 | 14.21 | 15.22 | 24.02 |

### `POST /api/jobs/score`: 100-Job Scoring Batch (10 VUs, Pure CPU / Allocation)

| Target | RPS | Requests | Err % | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Node 26 + Hono (`node:sqlite`) | **1382.5** | 13,834 | 0.00% | 7.17 | 6.25 | 12.56 | 15.18 | 44.60 |
| Bun 1.4 + Hono (`bun:sqlite`) | **1957.4** | 19,583 | 0.00% | 5.05 | 4.57 | 9.09 | 9.89 | 12.86 |
| Spring Boot 4.2.0 (OpenJDK 27 JVM) | **2494.8** | 24,959 | 0.00% | 3.90 | 3.95 | 5.40 | 7.47 | 14.69 |
| Spring Boot 4.2.0 (GraalVM CE 25 Native) | **1387.7** | 13,885 | 0.00% | 7.11 | 7.35 | 9.97 | 10.45 | 21.21 |
| Quarkus 4.0.1 (OpenJDK 27 JVM) | **2780.5** | 27,812 | 0.00% | 3.50 | 3.53 | 4.53 | 6.54 | 19.85 |
| Quarkus 4.0.1 (GraalVM CE 25 Native) | **1377.2** | 13,779 | 0.00% | 7.17 | 7.36 | 9.76 | 10.20 | 11.74 |
| Rust (Axum + rusqlite) | **6200.5** | 62,013 | 0.00% | 1.53 | 1.50 | 2.01 | 2.44 | 4.05 |

### `PATCH /api/jobs/{id}/triage` (4 VUs, SQLite WAL Write)

| Target | RPS | Requests | Err % | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Node 26 + Hono (`node:sqlite`) | **4915.5** | 49,220 | 0.00% | 0.78 | 0.43 | 0.95 | 6.72 | 35.44 |
| Bun 1.4 + Hono (`bun:sqlite`) | **11596.9** | 115,972 | 0.00% | 0.32 | 0.14 | 0.28 | 0.86 | 34.24 |
| Spring Boot 4.2.0 (OpenJDK 27 JVM) | **9489.8** | 94,962 | 0.00% | 0.39 | 0.20 | 0.31 | 6.25 | 51.76 |
| Spring Boot 4.2.0 (GraalVM CE 25 Native) | **8340.5** | 83,407 | 0.00% | 0.45 | 0.22 | 0.33 | 1.61 | 111.16 |
| Quarkus 4.0.1 (OpenJDK 27 JVM) | **10543.0** | 105,432 | 0.00% | 0.35 | 0.16 | 0.26 | 2.18 | 41.30 |
| Quarkus 4.0.1 (GraalVM CE 25 Native) | **9840.5** | 98,462 | 0.00% | 0.37 | 0.19 | 0.28 | 3.26 | 40.45 |
| Rust (Axum + rusqlite) | **13895.6** | 138,958 | 0.00% | 0.26 | 0.11 | 0.19 | 0.33 | 48.38 |

## 5. Backend k6 Throughput & Latency (2000-Row SQLite Dataset)

### `GET /api/jobs?sector=Tech&sort=rating&limit=50` (10 VUs)

| Target | RPS | Requests | Err % | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Node 26 + Hono (`node:sqlite`) | **34.4** | 353 | 0.00% | 287.15 | 266.45 | 524.30 | 603.11 | 1332.91 |
| Bun 1.4 + Hono (`bun:sqlite`) | **46.7** | 476 | 0.00% | 212.03 | 196.52 | 379.98 | 419.90 | 439.71 |
| Spring Boot 4.2.0 (OpenJDK 27 JVM) | **51.7** | 525 | 0.00% | 191.77 | 186.44 | 246.15 | 324.31 | 372.27 |
| Spring Boot 4.2.0 (GraalVM CE 25 Native) | **24.0** | 244 | 0.00% | 412.73 | 395.83 | 527.63 | 594.56 | 676.09 |
| Quarkus 4.0.1 (OpenJDK 27 JVM) | **55.0** | 558 | 0.00% | 180.61 | 178.40 | 209.22 | 284.84 | 429.93 |
| Quarkus 4.0.1 (GraalVM CE 25 Native) | **23.0** | 235 | 0.00% | 431.47 | 423.33 | 552.14 | 606.76 | 631.31 |
| Rust (Axum + rusqlite) | **206.9** | 2,080 | 0.00% | 48.10 | 47.91 | 52.41 | 59.77 | 83.00 |

### `POST /api/jobs/score`: 100-Job Scoring Batch (10 VUs, Pure CPU / Allocation)

| Target | RPS | Requests | Err % | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Node 26 + Hono (`node:sqlite`) | **1319.2** | 13,201 | 0.00% | 7.51 | 6.62 | 13.25 | 16.34 | 49.87 |
| Bun 1.4 + Hono (`bun:sqlite`) | **1948.1** | 19,490 | 0.00% | 5.08 | 4.60 | 9.14 | 9.88 | 11.56 |
| Spring Boot 4.2.0 (OpenJDK 27 JVM) | **2550.4** | 25,513 | 0.00% | 3.81 | 3.87 | 5.33 | 7.78 | 17.82 |
| Spring Boot 4.2.0 (GraalVM CE 25 Native) | **1395.1** | 13,961 | 0.00% | 7.07 | 7.32 | 9.95 | 10.57 | 16.19 |
| Quarkus 4.0.1 (OpenJDK 27 JVM) | **2790.3** | 27,911 | 0.00% | 3.49 | 3.52 | 4.72 | 6.64 | 13.73 |
| Quarkus 4.0.1 (GraalVM CE 25 Native) | **1368.6** | 13,694 | 0.00% | 7.22 | 7.37 | 9.79 | 10.42 | 18.51 |
| Rust (Axum + rusqlite) | **5863.7** | 58,645 | 0.00% | 1.62 | 1.57 | 2.18 | 2.68 | 5.58 |

### `PATCH /api/jobs/{id}/triage` (4 VUs, SQLite WAL Write)

| Target | RPS | Requests | Err % | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Node 26 + Hono (`node:sqlite`) | **5064.0** | 50,644 | 0.00% | 0.76 | 0.41 | 0.92 | 6.69 | 32.90 |
| Bun 1.4 + Hono (`bun:sqlite`) | **11545.1** | 115,454 | 0.00% | 0.32 | 0.14 | 0.28 | 0.82 | 31.49 |
| Spring Boot 4.2.0 (OpenJDK 27 JVM) | **9526.8** | 95,451 | 0.00% | 0.39 | 0.19 | 0.30 | 6.36 | 41.08 |
| Spring Boot 4.2.0 (GraalVM CE 25 Native) | **9037.3** | 90,447 | 0.00% | 0.41 | 0.22 | 0.33 | 2.28 | 30.32 |
| Quarkus 4.0.1 (OpenJDK 27 JVM) | **10647.6** | 106,478 | 0.00% | 0.34 | 0.15 | 0.26 | 6.38 | 37.45 |
| Quarkus 4.0.1 (GraalVM CE 25 Native) | **6111.1** | 61,112 | 0.00% | 0.62 | 0.19 | 0.28 | 1.28 | 153.27 |
| Rust (Axum + rusqlite) | **12823.2** | 128,332 | 0.00% | 0.28 | 0.12 | 0.20 | 0.38 | 45.36 |

![Backend 2000-Row Throughput (Higher is better)](./charts/backend-throughput-2000.svg)

![Backend 2000-Row p95 Latency (Lower is better)](./charts/backend-latency-p95-2000.svg)

## 6. Frontend Production Bundle Sizes

| Frontend | JS Raw / Gzip | CSS Raw / Gzip | HTML Raw / Gzip | Total Raw / Gzip |
|---|---:|---:|---:|---:|
| React 19.3.1 (Vite 8.4) | 258.39 / **76.56 KiB** | 8.92 / 2.20 KiB | 0.40 / 0.28 KiB | 267.72 / **79.05 KiB** |
| SolidJS 2.0.4 (Vite 8.4) | 83.44 / **27.56 KiB** | 8.92 / 2.20 KiB | 0.41 / 0.28 KiB | 92.77 / **30.05 KiB** |
| Angular 22.3 (Zoneless Signals) | 174.49 / **53.93 KiB** | 9.23 / 2.27 KiB | 1.42 / 0.80 KiB | 185.14 / **57.01 KiB** |

![Frontend Production Bundle Size (Lower is better)](./charts/frontend-bundle-gzip.svg)

## 7. Frontend Chromium Headless Runtime Metrics (500-Row Catalog, 5 Runs)

| Frontend | FCP Median | DOMContentLoaded | Catalog Mount (50 Cards) | Filter Update | Reset Filters | JS Heap Used | DOM Nodes | Script Time |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| React 19.3.1 (Vite 8.4) | **68.0 ms** | 39.0 ms | **106.5 ms** | 81.8 ms | 83.3 ms | **5.18 MiB** | 4,762 | 45.79 ms |
| SolidJS 2.0.4 (Vite 8.4) | **48.0 ms** | 30.9 ms | **88.4 ms** | 82.3 ms | 83.7 ms | **7.02 MiB** | 13,219 | 34.53 ms |
| Angular 22.3 (Zoneless Signals) | **56.0 ms** | 38.6 ms | **108.4 ms** | 82.0 ms | 83.3 ms | **4.97 MiB** | 5,580 | 26.36 ms |

![Frontend Chromium Latency Metrics (Lower is better)](./charts/frontend-runtime-metrics.svg)

## 8. Measured Architectural Takeaways

- **Cold Start:** `rust-axum` achieved the fastest median time-to-ready at **6.6 ms** (10.1 MiB idle RSS).
- **Memory Footprint:** `rust-axum` started with the lowest idle RSS at **10.1 MiB** (post-2000-row load: **94.4 MiB**).
- **2,000-Row Catalog Read Throughput:** `rust-axum` led `GET /api/jobs` at **206.9 req/s** (p95 **52.41 ms**, 0.00% errors).
- **100-Job Pure CPU Scoring (`POST /api/jobs/score`):** `rust-axum` led at **5863.7 req/s** (p95 **2.18 ms**).
- **SQLite Write Throughput (`PATCH /api/jobs/{id}/triage`):** `rust-axum` led at **12823.2 req/s** (p95 **0.20 ms**, 0.00% errors).
- **Frontend Transfer Size:** `solid` shipped the smallest gzipped bundle at **30.05 KiB** (27.56 KiB JS gzip).
- **Frontend Runtime Efficiency:** `solid` had the fastest median 50-card catalog mount (**88.4 ms**), and `angular` recorded the lowest median Chromium JS heap (**4.97 MiB**).

## 9. Which Stack Should You Choose?

### Backends

| Use Case / Priority | Recommended Target | Measured Justification |
|---|---|---|
| **Local CLI / Desktop Sidecar / Lowest Footprint & Highest Throughput** | **Rust (Axum + rusqlite)** (`rust-axum`) | **8.66 MiB** binary, **6.6 ms** cold start, **10.1 MiB** idle RSS, and #1 across all 2,000-row k6 tests (**206.9 rps** read, **5863.7 rps** score, **12823.2 rps** write). Zero runtime interpreter needed. |
| **Fastest Feature Iteration / Shared Full-Stack TypeScript** | **Bun 1.4 + Hono** (`bun-hono`) | **21.1 ms** cold start, **39.7 MiB** idle RSS, zero build step, and **46.7 rps** read / **11545.1 rps** write (2nd only to Rust on SQLite writes, without compiling a binary). |
| **Zero-New-Runtime Node.js Compatibility** | **Node 26 + Hono** (`node-hono`) | Uses built-in `node:sqlite` with native `--experimental-strip-types` (**120.2 ms** cold start, **121.9 MiB** idle RSS), solid when an environment mandates standard Node LTS rather than Bun. |
| **Java Enterprise Ecosystem: Scale-to-Zero vs Steady Throughput** | **Quarkus 4 (Native vs JVM)** | **GraalVM Native** wins on startup/RAM (**50.2 ms** cold start, **50.0 MiB** RSS, faster & ~41% leaner idle RSS than `spring-boot-native`), while **OpenJDK 27 C2 JIT** delivers ~2.4x higher peak catalog read RPS (**55.0 rps** vs **23.0 rps**) when long-running memory (~512 MiB) is acceptable. |
| **Spring Ecosystem Standard / Flyway + JdbcClient** | **Spring Boot 4.2 (JVM / Native)** | Industry-standard Spring MVC + `JdbcClient` + Flyway ergonomics; **JVM** sustains **51.7 rps** on 2,000-row reads, while **Native** cuts startup **17x** (**99.2 ms** vs **1726.0 ms**) at the cost of lower peak JIT throughput. |

### Frontends

| Use Case / Priority | Recommended Frontend | Measured Justification |
|---|---|---|
| **Smallest Bundle & Fastest Initial Paint / Catalog Mount** | **SolidJS 2.0 + Vite** | Smallest transfer size (**30.05 KiB** gzip), fastest FCP (**48.0 ms**), and fastest 50-card catalog mount (**88.4 ms**). Ideal for snappy local UIs. |
| **Structured Enterprise Forms / Lowest Chromium JS Heap** | **Angular 22 (Zoneless Signals)** | Lowest steady-state JS heap (**4.97 MiB**) and middleweight bundle (**57.01 KiB** gzip) without Zone.js overhead, with clean standalone signal components. |
| **Fastest Interactive Filter Updates & Broadest Ecosystem** | **React 19.3 + Vite** | Largest bundle (**79.05 KiB** gzip), yet matched or beat peers on interactive filter updates (**81.8 ms**) with low JS heap (**5.18 MiB**). |

## 10. Reproduce This Report

See [`benchmarks/README.md`](../README.md) for prerequisites and CLI flags, or run end-to-end inside the pinned Nix DevShell:

```bash
nix develop --command bash -c "\
  node benchmarks/run-backends.mjs && \
  node benchmarks/run-frontends.mjs && \
  node benchmarks/generate-report.mjs"
```

