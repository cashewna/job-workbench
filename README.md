# job-workbench

A local-first job-search workbench for **job portal lookup/scraping, public-transport commute & skill-fit triage scoring, application tracking with evidence uploads, Quick-Swap cover-letter generation, and `< 3 MiB` Typst Activity Report PDF export**, implemented identically across **7 interchangeable backends** and **3 frontend frameworks** for reproducible side-by-side benchmarking.

## Architecture & Multi-Stack Matrix

All implementations share one [OpenAPI 3.1 contract](contracts/openapi.yaml), SQLite WAL migrations ([`db/migrations/`](db/migrations)), and deterministic scoring fixtures ([`contracts/fixtures/`](contracts/fixtures)).

### Backends (7 benchmarked targets across 4 codebases)
- **TypeScript + Hono (`backends/ts-hono-app`)**: [`README.md`](backends/ts-hono-app/README.md)
  - `node-hono`: Node.js 26 (`--experimental-strip-types`, built-in `node:sqlite`)
  - `bun-hono`: Bun 1.4 (`bun:sqlite`)
- **Java Spring Boot 4.2 (`backends/spring-boot-app`)**: [`README.md`](backends/spring-boot-app/README.md)
  - `spring-boot-jvm`: OpenJDK 27 fat JAR (`JdbcClient` + Flyway 13.13)
  - `spring-boot-native`: GraalVM CE 25 native executable
- **Java Quarkus 4.0.1 (`backends/quarkus-app`)**: [`README.md`](backends/quarkus-app/README.md)
  - `quarkus-jvm`: OpenJDK 27 fast-jar (`Agroal` pool=1 + Flyway)
  - `quarkus-native`: GraalVM CE 25 native executable
- **Rust + Axum (`backends/rust-axum-app`)**: [`README.md`](backends/rust-axum-app/README.md)
  - `rust-axum`: Axum 0.8 + `rusqlite` bundled SQLite release binary (`8.66 MiB`)

### Frontends (Shared `@job-workbench/*` packages)
- **React 19.3.1 + Vite 8.4 (`frontends/react-app`)**: [`README.md`](frontends/react-app/README.md) (dev port `5173`)
- **SolidJS 2.0.4 + Vite 8.4 (`frontends/solid-app`)**: [`README.md`](frontends/solid-app/README.md) (dev port `5174`)
- **Angular 22.3 Zoneless Signals (`frontends/angular-app`)**: [`README.md`](frontends/angular-app/README.md) (dev port `5175`)

Shared libraries under `packages/`:
- [`packages/api-client`](packages/api-client): OpenAPI-generated TypeScript schema (`schema.d.ts`) + typed `WorkbenchApiClient`
- [`packages/ui-tokens`](packages/ui-tokens): Shared CSS design tokens and dark/light theme styles
- [`packages/quick-apply`](packages/quick-apply): Profile-driven placeholder rendering (`{{role}}`, `{{company}}`, `{{shortLocation}}`, etc.)

---

## Personalization & Profile Separation (`WORKBENCH_PROFILE_DIR`)

The public repository contains **no personal candidate information, private resumes, or home-address scoring rules**. Out of the box, every backend loads the generic `profiles/example/profile.json` ("Alex Rivera", `Metro City`) embedded/shipped in the repo.

To use the workbench with your own commute rubric, fit keywords, candidate contact details, Quick-Swap templates, and PDF resumes without modifying tracked git files:

1. **Create a private profile directory outside the repo:**
   ```bash
   mkdir -p ~/.config/job-workbench/personal/resumes
   cp profiles/example/profile.json ~/.config/job-workbench/personal/profile.json
   # Copy optional report presets if desired (e.g. profiles/presets/workforce-au.json)
   # Place your PDF resumes under ~/.config/job-workbench/personal/resumes/
   ```
2. **Edit `~/.config/job-workbench/personal/profile.json`** with your candidate info, `location` regex tiers + `excludePattern` guards, `fitRules` keyword boosts/penalties, `reportPreset`, and `quickApply` templates (standard JS/Java/Rust-compatible regexes; avoid lookbehind assertions).
3. **Launch any backend with `WORKBENCH_PROFILE_DIR` and an external `WORKBENCH_DATA_DIR`:**
   ```bash
   export WORKBENCH_PROFILE_DIR="$HOME/.config/job-workbench/personal"
   export WORKBENCH_DATA_DIR="$HOME/.local/share/job-workbench"
   ```
4. **Fine-tune labels at runtime from the UI:** Click **Settings** in any frontend to override `candidateName`, `candidateContact`, `homeLabel`, `metroLabel`, `reportHeading`, and `reportFooter` in SQLite (`V2__profile_settings.sql`) via `GET /api/profile` and `PUT /api/profile/settings`.

---

## One-Command Launch (No Heavy Toolchain Download)

Launch the workbench locally with a single command. It automatically picks your prebuilt `rust-axum` binary (serving the frontend on the same port via `WORKBENCH_STATIC_DIR`) or falls back to `node` (`node-hono`), uses XDG data/profile directories (`~/.local/share/job-workbench`, `~/.config/job-workbench/personal` or `profiles/example`), and avoids downloading the full benchmark Nix shell:

```bash
npm start
# or directly:
./scripts/launch.sh --frontend solid --backend auto --port 4325
```

If your host does not have `node` or `typst` installed, use the minimal Nix runtime shell (`nodejs_26`, `typst`, `sqlite`, `curl`) instead of the full benchmark `default` shell:

```bash
nix develop .#run --command ./scripts/launch.sh
```

## Quickstart (Pinned Nix DevShell)

The [`flake.nix`](flake.nix) DevShell provides reproducible pinned toolchains: OpenJDK 27, GraalVM CE 25, Maven, Node 26, Bun 1.4, Rust/Cargo + Clippy, Typst 0.15.1, SQLite 3.54, k6, hyperfine, and headless Chromium.

```bash
# 1. Enter Nix DevShell (or prefix commands with `nix develop --command ...`)
nix develop

# 2. Seed a local deterministic SQLite database
bun db/seed/generate_dataset.ts --count 100 --seed 42 --today 2026-12-01 --out /tmp/workbench.db

# 3. Start one backend (e.g. Rust Axum or Bun Hono) on port 4325
WORKBENCH_DB_PATH=/tmp/workbench.db \
WORKBENCH_DATA_DIR=/tmp/jw-data \
  ./backends/rust-axum-app/target/release/job-workbench-rust
# (Or: WORKBENCH_DB_PATH=/tmp/workbench.db bun run backends/ts-hono-app/src/bun-server.ts)

# 4. In another terminal, start any frontend
npm --workspace=@job-workbench/solid-app run dev
# Open http://127.0.0.1:5174/?api=http://127.0.0.1:4325
```

---

## Verification Matrix

```bash
# Shared packages, TypeScript scripts, & production frontend builds
npm run typecheck:packages
npm run typecheck:scripts
npm run test:packages
npm run build:frontends

# OpenAPI contract + scoring parity across all 7 backend targets
bun tests/contract/run-contract-suite.ts --all

# Cross-stack Playwright E2E matrix (all 3 frontends × representative backends)
bun tests/e2e/run-e2e-matrix.ts --frontends react,solid,angular --backends rust-axum,bun-hono,quarkus-native
```

---

## Reproducible Benchmarks & Portfolio Report

Full methodology, hardware specifications, **6 direction-labeled SVG charts**, and measured decision guidance live in [`benchmarks/results/BENCHMARK_REPORT.md`](benchmarks/results/BENCHMARK_REPORT.md) and [`benchmarks/README.md`](benchmarks/README.md).

```bash
nix develop --command bash -c "\
  bun benchmarks/run-backends.ts && \
  bun benchmarks/run-frontends.ts && \
  bun benchmarks/generate-report.ts"
```

### Key Measured Highlights (Linux x64, Ryzen 7 8845HS, 2,000-row SQLite DB)
- **Fastest Backend / Lowest Memory (`rust-axum`):** `6.6 ms` cold start, `10.1 MiB` idle RSS, `8.66 MiB` release binary, **`206.9 rps`** read (`p95 52.41 ms`), **`5863.7 rps`** scoring batch, **`12823.2 rps`** WAL write.
- **Fastest Zero-Compile Backend (`bun-hono`):** `21.1 ms` cold start, `39.7 MiB` idle RSS, `46.7 rps` read / `11545.1 rps` write.
- **Java Native vs JVM:** `quarkus-native` cuts startup ~19× (`50.2 ms` vs `969.4 ms`) and idle RSS ~4.3× (`50.0 MiB` vs `213.1 MiB`), while OpenJDK 27 C2 JIT leads Java steady read throughput (`55.0 rps` Quarkus JVM, `51.7 rps` Spring Boot JVM vs `23.0`/`24.0 rps` native).
- **Lightest & Fastest Initial Frontend (`solid`):** `30.05 KiB` total gzip bundle (`48.0 ms` FCP, `88.4 ms` 50-card mount); Angular leads lowest JS heap (`4.97 MiB`); React leads filter interaction (`81.8 ms`).

See [`docs/PLAN.md`](docs/PLAN.md) and [`docs/ADR-001-quarkus-version.md`](docs/ADR-001-quarkus-version.md) for architecture notes and version decisions.
