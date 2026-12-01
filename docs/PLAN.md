# job-workbench Architecture & Reproducible Benchmark Plan

> **Primary Goal:** Build a self-contained job scraping, triage scoring, application tracking, and Workforce Australia Effort PDF workbench with full parity to `career-ops/data/workbench/`.  
> **Secondary Goal:** Benchmark **6 backend targets** and **3 frontend targets** side-by-side behind a single OpenAPI 3.1 contract, shared SQLite schema, and shared CSS design tokens.

---

## 1. Verified Stack Matrix

| Layer | Technology | Target Version | Notes |
|---|---|---|---|
| **Java JVM** | OpenJDK 27 (`temurin-bin-27`) | 27 | JVM targets use JDK 27 (Compact Object Headers JEP 534, G1 default JEP 523). |
| **Java Native** | GraalVM CE 25 (`graalvmPackages.graalvm-ce`) | 25.x | Maven compiles with `--release 25` so identical bytecode runs on JDK 27 JVM and compiles cleanly to GraalVM 25 native executables. |
| **Backend 1 & 2** | Spring Boot (JVM & Native) | `4.2.0` | `JdbcClient`, Flyway `13.13.0`, `RestClient`, `springdoc-openapi` `3.2.1`, virtual threads. |
| **Backend 3 & 4** | Quarkus (JVM & Native) | `4.0.1` *(verified per [ADR-001](ADR-001-quarkus-version.md))* | Quarkus REST, Agroal + `db-kind=other` (`sqlite-jdbc`), `quarkus-flyway` (`13.12.2`), REST Client, SmallRye OpenAPI. |
| **Backend 5** | Node.js + Hono | Node `26.13.x` + Hono `4.13.x` | Built-in `node:sqlite` (`DatabaseSync`), `@hono/node-server`. |
| **Backend 6** | Bun + Hono | Bun `1.4.x` + Hono `4.13.x` | Built-in `bun:sqlite`, `Bun.serve`. |
| **DB** | SQLite + Flyway | `sqlite-jdbc` `3.54.1.0`, Flyway `13.12.2` (Quarkus BOM) / `13.13.0` (Boot) | `WAL`, `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL`. |
| **Frontend 1** | React + Vite + TS | React `19.3.1`, Vite `8.4.0` | Standard React 19.3 production build. |
| **Frontend 2** | SolidJS + Vite + TS | SolidJS `2.0.4`, `@solidjs/vite-plugin` `>=3.0`, Vite `8.4.0` | Fine-grained signals; uses Solid 2.0 `class` & `<For keyed={false}>`. |
| **Frontend 3** | Angular + TS | Angular `22.3.x` | Standalone-first, zoneless, signals, `@angular/build` (Vite + esbuild). |
| **PDF Export** | Typst CLI | `0.15.1` | Subprocess `typst compile`, `< 3 MiB` limit + `-list-only.pdf` fallback. |

---

## 2. Locked Architectural Decisions

1. **Modern Angular `22.3.x`** (standalone, zoneless, signals) rather than EOL AngularJS 1.x.
2. **Java on OpenJDK 27** (`--release 25` bytecode) for both Spring Boot and Quarkus to isolate framework overhead cleanly.
3. **JVM + GraalVM Native + Node + Bun** all backed by **pure SQL / JDBC (`sqlite-jdbc` / `node:sqlite` / `bun:sqlite`)** and shared `db/migrations/V1__init.sql` (no Hibernate ORM).
4. **Typst `0.15.1` CLI** for Workforce Australia Effort PDFs (isolated from pure HTTP/SQL load benchmarks).
5. **Standalone repo (`/home/kk/Projects/job-workbench`)** with an explicit read-only importer from `~/Projects/career-ops/data/` and synthetic 500/1,000/2,000-row dataset generators.
6. **Maven multi-module** (`backends/`) + **shared CSS stylesheet (`packages/ui-tokens/workbench.css`)** across all 3 frontends.

---

## 3. Repository Layout

```text
job-workbench/
├── flake.nix                         # Nix devShell: JDK 27, GraalVM 25, Maven, Node 26, Bun 1.4, Typst, SQLite, k6, hyperfine
├── Makefile                          # Build, parity-test, seed, and benchmark entrypoints
├── contracts/
│   ├── openapi.yaml                  # OpenAPI 3.1 single source of truth
│   └── fixtures/
│       └── scoring-vectors.json      # Golden triage test vectors extracted from career-ops parser.mjs
├── db/
│   ├── migrations/
│   │   └── V1__init.sql              # Shared SQLite schema (WAL, unique constraints, indexes)
│   └── seed/
│       ├── extract_golden_vectors.mjs
│       ├── import_career_ops.mjs     # One-way import from ~/Projects/career-ops/data/
│       └── generate_dataset.mjs      # Deterministic 500 / 1,000 / 2,000 job fixtures
├── backends/
│   ├── pom.xml
│   ├── core-domain/                  # Pure Java (--release 25): triage scorer, URL normalizer, SEEK DTO mapper, Typst builder
│   ├── spring-boot-app/              # Spring Boot 4.2.0 (JVM + GraalVM native)
│   ├── quarkus-app/                  # Quarkus (JVM + GraalVM native)
│   └── ts-hono-app/                  # Shared Hono 4.13.x core + Node (node:sqlite) & Bun (bun:sqlite) adapters
├── packages/
│   ├── api-client/                   # openapi-typescript types + typed fetch client
│   ├── ui-tokens/                    # Shared workbench.css, theme tokens, print CSS
│   └── quick-apply/                  # Pure-TS Quick-Swap cover letter templates & AGY prompt builder
├── frontends/
│   ├── react-app/                    # React 19.3.1 + Vite 8.4.0
│   ├── solid-app/                    # SolidJS 2.0.4 + @solidjs/vite-plugin + Vite 8.4.0
│   └── angular-app/                  # Angular 22.3.x (zoneless + signals)
├── benchmarks/
│   ├── mock-seek-server/             # Deterministic local SEEK v5 + JSON-LD HTTP fixture server
│   ├── backend/                      # Startup/TTFR probe, k6 workloads (S1–S4), /proc RSS sampler
│   ├── frontend/                     # Bundle gzip/brotli audit + Playwright CDP FCP/LCP/TTI/heap/interaction harness
│   └── report/                       # Statistical aggregation (median/IQR/p50/p95/p99) + Markdown report
├── tests/
│   ├── contract/                     # OpenAPI validation + golden parity verification across all 6 backends
│   └── e2e/                          # Playwright cross-stack parity suite (3 frontends × backends)
└── docs/
    ├── PLAN.md
    └── ADR-001-quarkus-version.md
```

---

## 4. Shared SQLite Domain Model (`V1__init.sql`)

- **`jobs`**: `id`, `portal`, `external_id`, `canonical_url` (`UNIQUE`), `company`, `role`, `location_raw`, `work_type`, `posted_date`, `closes_date`, `raw_meta`, `triage_status` (`Todo`/`Saved`/`Skip`), `pipeline_stage` (`Pending`/`Processed`), timestamps, plus partial unique index `ux_jobs_portal_external_id ON jobs(portal, external_id) WHERE external_id IS NOT NULL`.
- **`job_links`**: consolidated multi-portal URLs (`job_id` FK, `portal`, `label`, `url` `UNIQUE`).
- **`job_intel`**: `job_id` PK/FK, `salary_label`, `teaser`, `bullet_points_json`, `classification`, `subclassification`, `work_arrangement`, `location_label`, `resolved_loc_ovr`, `fit_score_ovr`, `oferta_score`, `jd_summary`, `closed`, `licence_risk_ovr`, `source`.
- **`applications`**: `id`, `job_id` FK, `applied_date`, `company`, `role`, `score_label`, `status`, `via`, `url`, `notes`, `pdf_status`, `report_ref`, timestamps.
- **`status_events`**: append-only transition ledger (`application_id` FK, `event_date`, `from_status`, `to_status`, `source`, `note`, `created_at`).
- **`evidence_files`**: metadata (`application_id` FK, `filename`, `storage_rel_path`, `mime_type`, `size_bytes <= 3145728`, `sha256`, `created_at`).
- **`scrape_runs`**: SEEK scrape audit & receipt history.

---

## 5. Shared OpenAPI 3.1 Contract (`contracts/openapi.yaml`)

- `GET /health/live` & `GET /health/ready` (`SELECT 1` readiness probe for TTFR/cold-start)
- `GET /api/jobs` (live triage scoring + optional filters/sort/pagination + month applied count + resume metadata)
- `POST /api/jobs/score` (pure triage scoring sweep for CPU/allocation microbenchmarking)
- `POST /api/jobs/lookup` (SEEK v5 `au.seek.com/api/jobsearch/v5/search?siteKey=AU-Main&jobId=...` + HTML JSON-LD fallback)
- `POST /api/jobs/add` (validation, canonical dedup `409 DUPLICATE_JOB`, persistence)
- `POST /api/jobs/scrape` (single-flight SEEK AU v5 batch scrape, `409 SCRAPE_IN_PROGRESS`)
- `PATCH /api/jobs/{id}/triage` (and `/api/state` compat)
- `PUT /api/jobs/{id}/intel` (decoupled AI/oferta evaluation upsert)
- `POST /api/apply` (`multipart/form-data` application log + `< 3 MiB` evidence upload)
- `POST /api/applications/{id}/evidence` & `GET /api/applications/{id}/evidence/{filename}`
- `GET /api/effort`, `POST /api/effort-pdf`, `GET /api/effort-pdf/{filename}`, `GET /api/resumes/{filename}`
- `GET /api/export/tracker.md`, `GET /api/export/jobs.csv`

---

## 6. Reproducible Benchmark Suite

### 6.1 Backend Targets (6)
1. Spring Boot `4.2.0` (OpenJDK 27 JVM)
2. Spring Boot `4.2.0` (GraalVM CE 25 Native)
3. Quarkus (`4.0.1` or `3.40 LTS`, OpenJDK 27 JVM)
4. Quarkus (`4.0.1` or `3.40 LTS`, GraalVM CE 25 Native)
5. Node `26.13.x` + Hono `4.13.x` (`node:sqlite`)
6. Bun `1.4.x` + Hono `4.13.x` (`bun:sqlite`)

**Metrics:** Artifact/binary size & clean build time; cold start & TTFR (`hyperfine` + microsecond HTTP probe over 10 cold launches); `/proc/<pid>/status` `VmRSS` & `VmHWM` (idle, post-warmup, under load, with optional `-Xmx256m` cap); `k6` throughput & p50/p95/p99 latency at 1 VU and 16 VUs across 500 / 1,000 / 2,000 rows (`S1_catalog_read`, `S2_triage_score_batch`, `S3_add_dedup_write`, `S4_mixed_realistic`), tracking SQLite lock/busy rates explicitly.

### 6.2 Frontend Targets (3)
1. React `19.3.1` + Vite `8.4.0`
2. SolidJS `2.0.4` + `@solidjs/vite-plugin` + Vite `8.4.0`
3. Angular `22.3.x` (standalone, zoneless, signals, `@angular/build`)

**Metrics:** Raw + gzip + brotli bundle sizes and chunk count; Playwright CDP cold load / FCP / LCP / TTI (unthrottled & throttled) at 500 / 1,000 / 2,000 cards; double-`rAF` interaction latency (initial render, sector pill toggle, Hills/Fresh toggles, char-by-char search, sort change, single-card triage change, modal open/close); CDP JS heap usage & DOM node/listener counts across 10 filter/sort sweeps.

---

## 7. Phased Roadmap

- **Phase 0:** Repo init, `flake.nix` toolchain verification, golden parity vectors extraction, Quarkus `4.0.1` vs `3.40 LTS` + SQLite native spike (`ADR-001`).
- **Phase 1:** `contracts/openapi.yaml`, `db/migrations/V1__init.sql`, seed/import scripts, `backends/core-domain` (Java) + golden parity JUnit 5 tests.
- **Phase 2:** Spring Boot `4.2.0` (JVM + Native), Quarkus (JVM + Native), Node + Hono (`node:sqlite`), Bun + Hono (`bun:sqlite`), and OpenAPI contract/parity test suite across all 6 backends.
- **Phase 3:** `packages/api-client`, `packages/ui-tokens`, `packages/quick-apply`, React/Solid/Angular apps, and Playwright cross-stack E2E suite.
- **Phase 4:** Mock SEEK server, `k6`/`hyperfine`/Playwright benchmark runners, statistical report aggregator, and portfolio documentation.
