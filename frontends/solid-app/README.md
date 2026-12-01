# SolidJS 2.0 Frontend (`solid-app`)

SolidJS `2.0.4` + TypeScript + Vite `8.4.0` implementation of the `job-workbench` UI using shared `@job-workbench/api-client`, `@job-workbench/ui-tokens`, and `@job-workbench/quick-apply` workspace packages.

---

## Development Server & Production Build

Run inside `nix develop` after workspace install from the repo root (`npm install`):

```bash
# Development server on http://127.0.0.1:5174 (strictPort)
npm --workspace=@job-workbench/solid-app run dev

# Point build-time default API URL at a non-default backend
VITE_API_BASE_URL=http://127.0.0.1:4325 npm --workspace=@job-workbench/solid-app run dev

# Production build -> frontends/solid-app/dist/
npm --workspace=@job-workbench/solid-app run build

# Preview production build on http://127.0.0.1:4174
npm --workspace=@job-workbench/solid-app run preview
```

---

## Connecting to Any Backend

`resolveApiBaseUrl({ envBase: import.meta.env.VITE_API_BASE_URL })` selects the backend URL in precedence order:

1. `?api=http://127.0.0.1:<port>` query string parameter
2. `window.__WORKBENCH_API_BASE__` runtime global
3. `VITE_API_BASE_URL` Vite env var (build/dev time)
4. Default fallback: `http://127.0.0.1:4325`

Example:

```text
http://127.0.0.1:5174/?api=http://127.0.0.1:4325
```

Use **Settings** in the header bar to persist candidate details, zone filter labels, and Effort PDF report headings in SQLite via `PUT /api/profile/settings`.

---

## Verification

```bash
npm --workspace=@job-workbench/solid-app run typecheck
npm --workspace=@job-workbench/solid-app run build

# Run Playwright E2E suite against backends
node tests/e2e/run-e2e-matrix.mjs --frontends solid --backends rust-axum,bun-hono
```

---

## Measured Benchmark Snapshot (500-Row Catalog)

From [`benchmarks/results/BENCHMARK_REPORT.md`](../../benchmarks/results/BENCHMARK_REPORT.md) (`solid` led bundle size, FCP, and initial catalog mount):

| Metric | Measured Value |
|---|---|
| Total Bundle (`dist/`) | `92.77 KiB` raw / **`30.05 KiB`** gzip (`27.56 KiB` JS gzip) |
| Headless Chromium FCP | **`48.0 ms`** (`DOMContentLoaded: 30.9 ms`) |
| 50-Card Catalog Mount | **`88.4 ms`** |
| Filter Update / Reset Latency | `82.3 ms` / `83.7 ms` |
| Chromium JS Heap Used | `7.02 MiB` (`13,219` DOM nodes) |
