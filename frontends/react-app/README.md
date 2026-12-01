# React 19.3 Frontend (`react-app`)

React `19.3.1` + TypeScript + Vite `8.4.0` implementation of the `job-workbench` UI using shared `@job-workbench/api-client`, `@job-workbench/ui-tokens`, and `@job-workbench/quick-apply` workspace packages.

---

## Development Server & Production Build

Run inside `nix develop` after ensuring workspace dependencies are installed from the repo root (`npm install`):

```bash
# Development server on http://127.0.0.1:5173 (strictPort)
npm --workspace=@job-workbench/react-app run dev

# Point build-time default API URL at a non-default backend
VITE_API_BASE_URL=http://127.0.0.1:4325 npm --workspace=@job-workbench/react-app run dev

# Production build -> frontends/react-app/dist/
npm --workspace=@job-workbench/react-app run build

# Preview production build on http://127.0.0.1:4173
npm --workspace=@job-workbench/react-app run preview
```

---

## Connecting to Any Backend

`resolveApiBaseUrl({ envBase: import.meta.env.VITE_API_BASE_URL })` picks the backend URL in this precedence order:

1. `?api=http://127.0.0.1:<port>` query string parameter
2. `window.__WORKBENCH_API_BASE__` runtime global
3. `VITE_API_BASE_URL` Vite env var (build/dev time)
4. Default fallback: `http://127.0.0.1:4325`

Example connecting to any backend running on `4325`:

```text
http://127.0.0.1:5173/?api=http://127.0.0.1:4325
```

Click **Settings** in the header bar to override candidate metadata, location filter labels (`homeLabel` / `metroLabel`), and Effort PDF headers in the backend SQLite database (`PUT /api/profile/settings`).

---

## Verification

```bash
npm --workspace=@job-workbench/react-app run typecheck
npm --workspace=@job-workbench/react-app run build

# Run Playwright E2E suite against a running or matrix-managed backend
node tests/e2e/run-e2e-matrix.mjs --frontends react --backends rust-axum,bun-hono
```

---

## Measured Benchmark Snapshot (500-Row Catalog)

From [`benchmarks/results/BENCHMARK_REPORT.md`](../../benchmarks/results/BENCHMARK_REPORT.md):

| Metric | Measured Value |
|---|---|
| Total Bundle (`dist/`) | `267.72 KiB` raw / **`79.05 KiB`** gzip (`76.56 KiB` JS gzip) |
| Headless Chromium FCP | `68.0 ms` (`DOMContentLoaded: 39.0 ms`) |
| 50-Card Catalog Mount | `106.5 ms` |
| Filter Update / Reset Latency | **`81.8 ms`** / `83.3 ms` |
| Chromium JS Heap Used | `5.18 MiB` (`4,762` DOM nodes) |
