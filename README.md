# job-workbench

Personal job-search workbench for **SEEK AU job scraping, Rouse Hill public-transport & CV-grounded triage scoring, application tracking, and Workforce Australia `< 3 MB` Effort PDF export** — built across multiple interchangeable backends and frontends to support a **reproducible side-by-side benchmark suite**.

## Primary Capabilities (Feature Parity with `career-ops/data/workbench`)
- **SQLite Canonical Storage:** Flyway-managed SQLite schema (`WAL`, `foreign_keys=ON`, unique `(portal, external_id)` & `canonical_url` constraints) plus Markdown/CSV export and legacy `career-ops` importer.
- **Job Ingestion:** SEEK AU v5 API scraping (`au.seek.com/api/jobsearch/v5/search?siteKey=AU-Main`), URL metadata lookup (SEEK v5 + JSON-LD fallback), and deduplicated manual add.
- **Deterministic Triage Scoring:** Rouse Hill M1 Metro / public-transport commute rubric (`Loc`), `cv.md`-grounded skill & seniority scoring (`Fit`), driver's-licence/field-travel risk detection, and sector/freshness classification.
- **Application Tracking & Workforce AU Export:** Application logging with status audit trail, `< 3 MiB` evidence file archival, and Typst `0.15.1` Job Search Effort PDF compilation with automatic list-only fallback.
- **Decoupled AI Boundary:** Quick-Swap cover letter templates and "Ask AGY" prompt hand-offs stay deterministic; LLM evaluation and Playwright ATS automation remain external.

## Multi-Stack Benchmark Matrix
- **Backends (Shared OpenAPI 3.1 Contract):**
  - Spring Boot `4.2.0` (OpenJDK 27 JVM & GraalVM CE 25 Native)
  - Quarkus `4.0.1` / `3.40 LTS` (OpenJDK 27 JVM & GraalVM CE 25 Native)
  - Node `26.13.x` + Hono `4.13.x` (`node:sqlite`)
  - Bun `1.4.x` + Hono `4.13.x` (`bun:sqlite`)
- **Frontends (Shared Design Tokens & API Client):**
  - React `19.3.1` (Vite `8.4.0`)
  - SolidJS `2.0.4` (`@solidjs/vite-plugin` + Vite `8.4.0`)
  - Angular `22.3.x` (standalone, zoneless, signals, `@angular/build`)

See [docs/PLAN.md](docs/PLAN.md) for the full architecture, schema, OpenAPI contract, and benchmark methodology.
