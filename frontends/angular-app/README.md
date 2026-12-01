# Angular 22.3 Frontend (`angular-app`)

Standalone zoneless signal-based Angular `22.3.0` (`provideZonelessChangeDetection()`, `ChangeDetectionStrategy.OnPush`) implementation of the `job-workbench` UI consuming `@job-workbench/api-client`, `@job-workbench/ui-tokens`, and `@job-workbench/quick-apply`.

---

## Development Server & Production Build

Run inside `nix develop` after workspace install from the repo root (`npm install`):

```bash
# Development server on http://127.0.0.1:5175
npm --workspace=@job-workbench/angular-app run dev

# Production build -> frontends/angular-app/dist/browser/
npm --workspace=@job-workbench/angular-app run build
```

> **Note:** Production static assets are emitted under `frontends/angular-app/dist/browser/` (by `@angular/build:application`).

---

## Connecting to Any Backend

`AppComponent` initializes `WorkbenchApiClient(resolveApiBaseUrl())` using this precedence order:

1. `?api=http://127.0.0.1:<port>` query string parameter
2. `window.__WORKBENCH_API_BASE__` runtime global
3. Default fallback: `http://127.0.0.1:4325`

Example:

```text
http://127.0.0.1:5175/?api=http://127.0.0.1:4325
```

Click **Settings** in the header bar to override candidate details, location labels (`homeLabel` / `metroLabel`), and Effort PDF headers in SQLite via `PUT /api/profile/settings`.

---

## Verification

```bash
npm --workspace=@job-workbench/angular-app run typecheck
npm --workspace=@job-workbench/angular-app run build

# Run Playwright E2E suite against backends
node tests/e2e/run-e2e-matrix.mjs --frontends angular --backends rust-axum,bun-hono
```

---

## Measured Benchmark Snapshot (500-Row Catalog)

From [`benchmarks/results/BENCHMARK_REPORT.md`](../../benchmarks/results/BENCHMARK_REPORT.md) (`angular` achieved the lowest Chromium JS heap usage):

| Metric | Measured Value |
|---|---|
| Total Bundle (`dist/browser/`) | `185.14 KiB` raw / **`57.01 KiB`** gzip (`53.93 KiB` JS gzip) |
| Headless Chromium FCP | `56.0 ms` (`DOMContentLoaded: 38.6 ms`) |
| 50-Card Catalog Mount | `108.4 ms` |
| Filter Update / Reset Latency | `82.0 ms` / `83.3 ms` |
| Chromium JS Heap Used | **`4.97 MiB`** (`5,580` DOM nodes) |
