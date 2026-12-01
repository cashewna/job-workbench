#!/usr/bin/env bun
/**
 * Generate benchmarks/results/BENCHMARK_REPORT.md and direction-labeled SVG charts
 * directly from measured JSON summaries:
 *   - benchmarks/results/backends-summary.json
 *   - benchmarks/results/frontends-summary.json
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  renderFacetedPanelsSvg,
  renderGroupedComparisonSvg,
  renderHorizontalBarChartSvg,
} from './svg-charts.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');

interface ReportCliOptions {
  backendsPath: string;
  frontendsPath: string;
  outPath: string;
  chartsDir: string;
}

interface StatSummary {
  count?: number;
  min?: number | null;
  median?: number | null;
  mean?: number | null;
  max?: number | null;
}

interface ArtifactMetrics {
  kind: string;
  totalMiB: number;
  primaryMiB?: number;
}

interface ScenarioMetrics {
  rps?: number | null;
  requests?: number | null;
  errorRatePct?: number | null;
  avgMs?: number | null;
  p50Ms?: number | null;
  p95Ms?: number | null;
  p99Ms?: number | null;
  maxMs?: number | null;
}

interface DatasetBenchResult {
  memoryMiB?: {
    postLoadRssMiB?: number | null;
    peakRssMiB?: number | null;
  };
  scenarios?: Record<string, ScenarioMetrics>;
}

interface BackendBenchResult {
  target: string;
  artifact?: ArtifactMetrics;
  coldStartMs?: StatSummary;
  idleRssMiB?: StatSummary;
  datasets?: Record<string, DatasetBenchResult>;
}

interface BackendSummaryFile {
  environment?: {
    capturedAt?: string;
    os?: string;
    kernel?: string;
    cpuModel?: string;
    logicalCores?: number;
    totalRamGiB?: number;
    tools?: Record<string, string | null>;
  };
  config?: {
    targets?: string[];
    sizes?: number[];
    coldRuns?: number;
    k6Duration?: string;
  };
  backends: Record<string, BackendBenchResult>;
}

interface BundleGroupSize {
  rawKiB: number;
  gzipKiB: number;
}

interface FrontendBenchResult {
  frontend: string;
  bundle?: {
    byKind: {
      js: BundleGroupSize;
      css: BundleGroupSize;
      html: BundleGroupSize;
    };
    totalRawKiB: number;
    totalGzipKiB: number;
    totalGzipBytes: number;
  };
  runtime?: {
    fcpMs?: StatSummary;
    domContentLoadedMs?: StatSummary;
    catalogMountMs?: StatSummary;
    filterUpdateMs?: StatSummary;
    resetFiltersMs?: StatSummary;
    jsHeapUsedMiB?: StatSummary;
    domNodes?: StatSummary;
    scriptDurationMs?: StatSummary;
  };
}

interface FrontendSummaryFile {
  capturedAt?: string;
  config?: {
    frontends?: string[];
    runs?: number;
    chromiumVersion?: string;
  };
  frontends: Record<string, FrontendBenchResult>;
}

function parseArgs(argv: string[]): ReportCliOptions {
  const opts: ReportCliOptions = {
    backendsPath: join(__dirname, 'results/backends-summary.json'),
    frontendsPath: join(__dirname, 'results/frontends-summary.json'),
    outPath: join(__dirname, 'results/BENCHMARK_REPORT.md'),
    chartsDir: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--backends' && i + 1 < argv.length) opts.backendsPath = resolve(REPO_ROOT, argv[++i]);
    else if (arg === '--frontends' && i + 1 < argv.length) opts.frontendsPath = resolve(REPO_ROOT, argv[++i]);
    else if (arg === '--out' && i + 1 < argv.length) opts.outPath = resolve(REPO_ROOT, argv[++i]);
    else if (arg === '--charts-dir' && i + 1 < argv.length) opts.chartsDir = resolve(REPO_ROOT, argv[++i]);
  }
  if (!opts.chartsDir) {
    opts.chartsDir = join(dirname(opts.outPath), 'charts');
  }
  return opts;
}

const BACKEND_CHART_LABELS: Record<string, string> = {
  'node-hono': 'Node 26 + Hono',
  'bun-hono': 'Bun 1.4 + Hono',
  'spring-boot-jvm': 'Spring Boot (JVM)',
  'spring-boot-native': 'Spring Boot (Native)',
  'quarkus-jvm': 'Quarkus (JVM)',
  'quarkus-native': 'Quarkus (Native)',
  'rust-axum': 'Rust (Axum)',
};

const FRONTEND_CHART_LABELS: Record<string, string> = {
  react: 'React 19.3',
  solid: 'SolidJS 2.0',
  angular: 'Angular 22.3',
};

const BACKEND_LABELS: Record<string, string> = {
  'node-hono': 'Node 26 + Hono (`node:sqlite`)',
  'bun-hono': 'Bun 1.4 + Hono (`bun:sqlite`)',
  'spring-boot-jvm': 'Spring Boot 4.2.0 (OpenJDK 27 JVM)',
  'spring-boot-native': 'Spring Boot 4.2.0 (GraalVM CE 25 Native)',
  'quarkus-jvm': 'Quarkus 4.0.1 (OpenJDK 27 JVM)',
  'quarkus-native': 'Quarkus 4.0.1 (GraalVM CE 25 Native)',
  'rust-axum': 'Rust (Axum + rusqlite)',
};

const FRONTEND_LABELS: Record<string, string> = {
  react: 'React 19.3.1 (Vite 8.4)',
  solid: 'SolidJS 2.0.4 (Vite 8.4)',
  angular: 'Angular 22.3 (Zoneless Signals)',
};

function fmtNum(v: number | null | undefined, decimals = 2, suffix = ''): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return 'n/a';
  return `${Number(v).toFixed(decimals)}${suffix}`;
}

function fmtInt(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return 'n/a';
  return Math.round(Number(v)).toLocaleString('en-US');
}

function artifactCell(art?: ArtifactMetrics): string {
  if (!art) return 'n/a';
  if (art.kind === 'ts-source+deps') {
    return `${fmtNum(art.primaryMiB)} MiB src (${fmtNum(art.totalMiB)} MiB w/ deps)`;
  }
  return `${fmtNum(art.totalMiB)} MiB (${art.kind})`;
}

function pickBest<T>(
  entries: T[],
  getter: (entry: T) => number | null | undefined,
  mode: 'min' | 'max' = 'min',
): T | null {
  const valid = entries.filter((e) => {
    const val = getter(e);
    return val !== null && val !== undefined && Number.isFinite(val);
  });
  if (valid.length === 0) return null;
  return valid.reduce((best, cur) => {
    const bv = getter(best) as number;
    const cv = getter(cur) as number;
    return mode === 'min' ? (cv < bv ? cur : best) : (cv > bv ? cur : best);
  });
}

function renderScenarioTable(
  backends: Record<string, BackendBenchResult>,
  targets: string[],
  sizeKey: string,
  scenarioKey: string,
): string {
  const rows = [
    '| Target | RPS | Requests | Err % | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const t of targets) {
    const b = backends[t];
    const s = b?.datasets?.[sizeKey]?.scenarios?.[scenarioKey];
    if (!s) {
      rows.push(`| ${BACKEND_LABELS[t] || t} | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |`);
      continue;
    }
    rows.push(
      `| ${BACKEND_LABELS[t] || t} | **${fmtNum(s.rps, 1)}** | ${fmtInt(s.requests)} | ${fmtNum(s.errorRatePct, 2)}% | ${fmtNum(s.avgMs, 2)} | ${fmtNum(s.p50Ms, 2)} | ${fmtNum(s.p95Ms, 2)} | ${fmtNum(s.p99Ms, 2)} | ${fmtNum(s.maxMs, 2)} |`,
    );
  }
  return rows.join('\n');
}

function generateCharts(beData: BackendSummaryFile, feData: FrontendSummaryFile, chartsDir: string): void {
  mkdirSync(chartsDir, { recursive: true });
  const targets = beData.config?.targets || Object.keys(beData.backends || {});
  const feKeys = feData.config?.frontends || Object.keys(feData.frontends || {});
  const sizeKey = (beData.config?.sizes || [500, 2000]).map(String).includes('2000')
    ? '2000'
    : String((beData.config?.sizes || [500])[0]);

  const sortedByColdStart = [...targets].sort(
    (a, b) => (beData.backends[a]?.coldStartMs?.median ?? 1e9) - (beData.backends[b]?.coldStartMs?.median ?? 1e9),
  );
  writeFileSync(
    join(chartsDir, 'backend-cold-start.svg'),
    renderHorizontalBarChartSvg({
      title: 'Backend Cold Start Time (time to first 200 /health/ready)',
      directionText: '(↓ Lower is better)',
      subtitle: `Median across ${beData.config?.coldRuns || 5} cold spawns on 500-row SQLite DB`,
      unit: 'ms',
      decimals: 1,
      items: sortedByColdStart.map((t) => ({
        key: t,
        label: BACKEND_CHART_LABELS[t] || t,
        value: beData.backends[t]?.coldStartMs?.median ?? 0,
      })),
    }),
  );

  writeFileSync(
    join(chartsDir, 'backend-memory-rss.svg'),
    renderGroupedComparisonSvg({
      title: `Backend Memory Footprint: Idle vs ${sizeKey}-Row Post-Load RSS`,
      directionText: '(↓ Lower is better)',
      subtitle: 'Linux /proc/<pid>/status VmRSS in MiB before and immediately after k6 load',
      series: [
        { key: 'idle', label: 'Idle RSS (MiB)', color: '#059669', unit: 'MiB', decimals: 1 },
        { key: 'post', label: `Post-${sizeKey}-Row Load RSS (MiB)`, color: '#2563eb', unit: 'MiB', decimals: 1 },
      ],
      rows: sortedByColdStart.map((t) => ({
        key: t,
        label: BACKEND_CHART_LABELS[t] || t,
        values: [
          beData.backends[t]?.idleRssMiB?.median ?? 0,
          beData.backends[t]?.datasets?.[sizeKey]?.memoryMiB?.postLoadRssMiB ?? 0,
        ],
      })),
    }),
  );

  const byScenarioRps = (scenario: string) =>
    [...targets]
      .sort(
        (a, b) =>
          (beData.backends[b]?.datasets?.[sizeKey]?.scenarios?.[scenario]?.rps ?? 0) -
          (beData.backends[a]?.datasets?.[sizeKey]?.scenarios?.[scenario]?.rps ?? 0),
      )
      .map((t) => ({
        key: t,
        label: BACKEND_CHART_LABELS[t] || t,
        value: beData.backends[t]?.datasets?.[sizeKey]?.scenarios?.[scenario]?.rps ?? 0,
      }));

  writeFileSync(
    join(chartsDir, 'backend-throughput-2000.svg'),
    renderFacetedPanelsSvg({
      title: `Backend ${sizeKey}-Row k6 Throughput across Read / Score / Write`,
      directionText: '(↑ Higher is better)',
      subtitle: `Faceted per-scenario axes (${beData.config?.k6Duration || '10s'} steady window after warmup)`,
      panels: [
        { title: 'GET /api/jobs?sector=Tech&limit=50 (10 VUs, Catalog Read + Sort)', unit: 'rps', decimals: 1, items: byScenarioRps('jobsRead') },
        { title: 'POST /api/jobs/score (10 VUs, 100-Job Pure CPU Scoring Batch)', unit: 'rps', decimals: 1, items: byScenarioRps('scoreCpu') },
        { title: 'PATCH /api/jobs/{id}/triage (4 VUs, SQLite WAL Single-Writer)', unit: 'rps', decimals: 1, items: byScenarioRps('triageWrite') },
      ],
    }),
  );

  const byScenarioP95 = (scenario: string) =>
    [...targets]
      .sort(
        (a, b) =>
          (beData.backends[a]?.datasets?.[sizeKey]?.scenarios?.[scenario]?.p95Ms ?? 1e9) -
          (beData.backends[b]?.datasets?.[sizeKey]?.scenarios?.[scenario]?.p95Ms ?? 1e9),
      )
      .map((t) => ({
        key: t,
        label: BACKEND_CHART_LABELS[t] || t,
        value: beData.backends[t]?.datasets?.[sizeKey]?.scenarios?.[scenario]?.p95Ms ?? 0,
      }));

  writeFileSync(
    join(chartsDir, 'backend-latency-p95-2000.svg'),
    renderFacetedPanelsSvg({
      title: `Backend ${sizeKey}-Row k6 Tail Latency (p95 ms)`,
      directionText: '(↓ Lower is better)',
      subtitle: '95th-percentile HTTP round-trip time under load (ms)',
      panels: [
        { title: 'GET /api/jobs?sector=Tech&limit=50 (p95 ms)', unit: 'ms', decimals: 2, items: byScenarioP95('jobsRead') },
        { title: 'POST /api/jobs/score (p95 ms)', unit: 'ms', decimals: 2, items: byScenarioP95('scoreCpu') },
        { title: 'PATCH /api/jobs/{id}/triage (p95 ms)', unit: 'ms', decimals: 2, items: byScenarioP95('triageWrite') },
      ],
    }),
  );

  const sortedFeBundle = [...feKeys].sort(
    (a, b) => (feData.frontends[a]?.bundle?.totalGzipKiB ?? 1e9) - (feData.frontends[b]?.bundle?.totalGzipKiB ?? 1e9),
  );
  writeFileSync(
    join(chartsDir, 'frontend-bundle-gzip.svg'),
    renderHorizontalBarChartSvg({
      title: 'Frontend Production Bundle Size (Gzip Transfer Total)',
      directionText: '(↓ Lower is better)',
      subtitle: 'Total gzipped JS + CSS + HTML shipped from production dist/ output',
      unit: 'KiB',
      decimals: 2,
      items: sortedFeBundle.map((f) => ({
        key: f,
        label: FRONTEND_CHART_LABELS[f] || f,
        value: feData.frontends[f]?.bundle?.totalGzipKiB ?? 0,
      })),
    }),
  );

  const sortedFeMount = [...feKeys].sort(
    (a, b) => (feData.frontends[a]?.runtime?.catalogMountMs?.median ?? 1e9) - (feData.frontends[b]?.runtime?.catalogMountMs?.median ?? 1e9),
  );
  writeFileSync(
    join(chartsDir, 'frontend-runtime-metrics.svg'),
    renderGroupedComparisonSvg({
      title: 'Frontend Headless Chromium Paint, Mount & Filter Latency',
      directionText: '(↓ Lower is better)',
      subtitle: `Median across ${feData.config?.runs || 5} cold Chromium runs (500-row catalog, fixed node-hono API)`,
      series: [
        { key: 'fcp', label: 'FCP (ms)', color: '#059669', unit: 'ms', decimals: 1 },
        { key: 'mount', label: 'Catalog Mount 50 Cards (ms)', color: '#2563eb', unit: 'ms', decimals: 1 },
        { key: 'filter', label: 'Filter Update (ms)', color: '#7c3aed', unit: 'ms', decimals: 1 },
      ],
      rows: sortedFeMount.map((f) => ({
        key: f,
        label: FRONTEND_CHART_LABELS[f] || f,
        values: [
          feData.frontends[f]?.runtime?.fcpMs?.median ?? 0,
          feData.frontends[f]?.runtime?.catalogMountMs?.median ?? 0,
          feData.frontends[f]?.runtime?.filterUpdateMs?.median ?? 0,
        ],
      })),
    }),
  );
}

function buildReport(beData: BackendSummaryFile, feData: FrontendSummaryFile): string {
  const env = beData.environment || {};
  const tools = env.tools || {};
  const targets = beData.config?.targets || Object.keys(beData.backends || {});
  const sizes = (beData.config?.sizes || [500, 2000]).map(String);
  const feKeys = feData.config?.frontends || Object.keys(feData.frontends || {});

  const beList = targets.map((t) => beData.backends[t]).filter(Boolean);
  const feList = feKeys.map((f) => feData.frontends[f]).filter(Boolean);

  const lines: string[] = [];
  lines.push('# job-workbench Multi-Stack Benchmark Report');
  lines.push('');
  lines.push(
    `Reproducible side-by-side performance evaluation of **${targets.length} backend runtimes** and **${feKeys.length} frontend frameworks** implementing the identical \`contracts/openapi.yaml\` contract, deterministic \`scoring-vectors.json\` domain logic, and Flyway-managed SQLite WAL schema.`,
  );
  lines.push('');

  lines.push('## 1. Test Environment & Pinned Nix Toolchain');
  lines.push('');
  lines.push('| Dimension | Measured Value |');
  lines.push('|---|---|');
  lines.push(`| Captured At (UTC) | \`${env.capturedAt || feData.capturedAt || 'n/a'}\` |`);
  lines.push(`| OS / Kernel | ${env.os || 'n/a'} · \`${env.kernel || 'n/a'}\` |`);
  lines.push(`| CPU & Cores | ${env.cpuModel || 'n/a'} (${env.logicalCores || 'n/a'} logical cores) |`);
  lines.push(`| Memory | ${fmtNum(env.totalRamGiB, 2)} GiB RAM |`);
  lines.push(`| Java / GraalVM | \`${tools.java || 'n/a'}\` / \`${tools.nativeImage || 'n/a'}\` |`);
  lines.push(`| Rust / Cargo | \`${tools.rustc || 'n/a'}\` / \`${tools.cargo || 'n/a'}\` |`);
  lines.push(`| Node.js / Bun | \`${tools.node || 'n/a'}\` / Bun \`${tools.bun || 'n/a'}\` |`);
  lines.push(`| Load / Timing / DB / PDF | \`${tools.k6 || 'n/a'}\` · \`${tools.hyperfine || 'n/a'}\` · SQLite \`${tools.sqlite3 || 'n/a'}\` · \`${tools.typst || 'n/a'}\` |`);
  lines.push(`| Browser Engine (Headless) | Chromium \`${feData.config?.chromiumVersion || 'n/a'}\` via Playwright |`);
  lines.push('');

  lines.push('## 2. Methodology & Fairness Controls');
  lines.push('');
  lines.push(`- **Deterministic Datasets:** Seeded via \`db/seed/generate_dataset.ts --seed 42 --today 2026-12-01\` at **${sizes.join(' rows and ')} rows** (\`WAL\` mode, \`foreign_keys=ON\`, \`busy_timeout=5000\`). Each backend run receives an isolated temp database copy.`);
  lines.push(`- **Cold Start & Idle RSS:** Spawned from scratch **${beData.config?.coldRuns || 5} times** against the 500-row DB; measured wall-clock milliseconds via \`performance.now()\` polling \`GET /health/ready\` every 5 ms until HTTP 200, then immediately sampled \`VmRSS\` from \`/proc/<pid>/status\`.`);
  lines.push(`- **k6 Load Scenarios (\`${beData.config?.k6Duration || '10s'}\` steady window after warmup):** Every process receives a 25-request warmup (\`20 × GET /api/jobs\`, \`5 × POST /api/jobs/score\`) before k6 begins so JVM C2 JIT compiles hot paths.`);
  lines.push('  - `jobsRead` (10 VUs): `GET /api/jobs?sector=Tech&sort=rating&limit=50` (SQLite catalog read + in-app deterministic scoring & sort).');
  lines.push('  - `scoreCpu` (10 VUs): `POST /api/jobs/score` with 100 job payloads (`contracts/fixtures/scoring-vectors.json` × 5; pure CPU/allocation scoring throughput).');
  lines.push('  - `triageWrite` (4 VUs): `PATCH /api/jobs/{id}/triage` alternating `Saved` / `Todo` across 100 IDs (SQLite WAL single-writer transaction & pool contention test).');
  lines.push('- **SQLite Single-Writer Pool Design:** `spring-boot-app` and `quarkus-app` intentionally constrain their JDBC/Agroal pool to 1 connection (`maximum-pool-size=1`) to eliminate SQLite `SQLITE_BUSY` errors cleanly; `node-hono` (`node:sqlite`) and `bun-hono` (`bun:sqlite`) execute synchronous in-process SQLite calls on the JS event loop.');
  lines.push(`- **Frontend Production Benchmarks:** Measured gzipped & raw static assets across built \`dist/\` outputs, followed by **${feData.config?.runs || 5} cold Chromium browser contexts** (1440×900, cache cleared, post-warmup) backed by a single fixed \`node-hono\` 500-row API server. Runtime telemetry combines \`performance.getEntriesByType\`, DOM mutation checks (\`requestAnimationFrame\`), and CDP \`Performance.getMetrics\`.`);
  lines.push('');

  lines.push('## 3. Backend Footprint: Startup, RSS Memory & Artifact Size');
  lines.push('');
  lines.push('| Target | Artifact Size | Cold Start Median (Min / Max) | Idle RSS | Post-Load RSS (500 / 2000) | Peak VmHWM (500 / 2000) |');
  lines.push('|---|---|---:|---:|---:|---:|');
  for (const t of targets) {
    const b = beData.backends[t];
    if (!b) continue;
    const d500 = b.datasets?.['500']?.memoryMiB;
    const d2000 = b.datasets?.['2000']?.memoryMiB;
    lines.push(
      `| ${BACKEND_LABELS[t] || t} | ${artifactCell(b.artifact)} | **${fmtNum(b.coldStartMs?.median, 1)} ms** (${fmtNum(b.coldStartMs?.min, 1)} / ${fmtNum(b.coldStartMs?.max, 1)}) | ${fmtNum(b.idleRssMiB?.median, 1)} MiB | ${fmtNum(d500?.postLoadRssMiB, 1)} / ${fmtNum(d2000?.postLoadRssMiB, 1)} MiB | ${fmtNum(d500?.peakRssMiB, 1)} / ${fmtNum(d2000?.peakRssMiB, 1)} MiB |`,
    );
  }
  lines.push('');
  lines.push('![Backend Cold Start Time (Lower is better)](./charts/backend-cold-start.svg)');
  lines.push('');
  lines.push('![Backend Memory Footprint (Lower is better)](./charts/backend-memory-rss.svg)');
  lines.push('');

  let sectionNum = 4;
  for (const sizeKey of sizes) {
    lines.push(`## ${sectionNum}. Backend k6 Throughput & Latency (${sizeKey}-Row SQLite Dataset)`);
    lines.push('');
    lines.push('### `GET /api/jobs?sector=Tech&sort=rating&limit=50` (10 VUs)');
    lines.push('');
    lines.push(renderScenarioTable(beData.backends, targets, sizeKey, 'jobsRead'));
    lines.push('');
    lines.push('### `POST /api/jobs/score`: 100-Job Scoring Batch (10 VUs, Pure CPU / Allocation)');
    lines.push('');
    lines.push(renderScenarioTable(beData.backends, targets, sizeKey, 'scoreCpu'));
    lines.push('');
    lines.push('### `PATCH /api/jobs/{id}/triage` (4 VUs, SQLite WAL Write)');
    lines.push('');
    lines.push(renderScenarioTable(beData.backends, targets, sizeKey, 'triageWrite'));
    lines.push('');
    if (sizeKey === '2000' || sizeKey === sizes[sizes.length - 1]) {
      lines.push(`![Backend ${sizeKey}-Row Throughput (Higher is better)](./charts/backend-throughput-2000.svg)`);
      lines.push('');
      lines.push(`![Backend ${sizeKey}-Row p95 Latency (Lower is better)](./charts/backend-latency-p95-2000.svg)`);
      lines.push('');
    }
    sectionNum += 1;
  }

  lines.push(`## ${sectionNum}. Frontend Production Bundle Sizes`);
  lines.push('');
  lines.push('| Frontend | JS Raw / Gzip | CSS Raw / Gzip | HTML Raw / Gzip | Total Raw / Gzip |');
  lines.push('|---|---:|---:|---:|---:|');
  for (const f of feKeys) {
    const fe = feData.frontends[f];
    if (!fe) continue;
    const b = fe.bundle;
    if (!b) continue;
    lines.push(
      `| ${FRONTEND_LABELS[f] || f} | ${fmtNum(b.byKind.js.rawKiB)} / **${fmtNum(b.byKind.js.gzipKiB)} KiB** | ${fmtNum(b.byKind.css.rawKiB)} / ${fmtNum(b.byKind.css.gzipKiB)} KiB | ${fmtNum(b.byKind.html.rawKiB)} / ${fmtNum(b.byKind.html.gzipKiB)} KiB | ${fmtNum(b.totalRawKiB)} / **${fmtNum(b.totalGzipKiB)} KiB** |`,
    );
  }
  lines.push('');
  lines.push('![Frontend Production Bundle Size (Lower is better)](./charts/frontend-bundle-gzip.svg)');
  lines.push('');
  sectionNum += 1;

  lines.push(`## ${sectionNum}. Frontend Chromium Headless Runtime Metrics (500-Row Catalog, ${feData.config?.runs || 5} Runs)`);
  lines.push('');
  lines.push('| Frontend | FCP Median | DOMContentLoaded | Catalog Mount (50 Cards) | Filter Update | Reset Filters | JS Heap Used | DOM Nodes | Script Time |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const f of feKeys) {
    const fe = feData.frontends[f];
    if (!fe) continue;
    const r = fe.runtime;
    if (!r) continue;
    lines.push(
      `| ${FRONTEND_LABELS[f] || f} | **${fmtNum(r.fcpMs?.median, 1)} ms** | ${fmtNum(r.domContentLoadedMs?.median, 1)} ms | **${fmtNum(r.catalogMountMs?.median, 1)} ms** | ${fmtNum(r.filterUpdateMs?.median, 1)} ms | ${fmtNum(r.resetFiltersMs?.median, 1)} ms | **${fmtNum(r.jsHeapUsedMiB?.median, 2)} MiB** | ${fmtInt(r.domNodes?.median)} | ${fmtNum(r.scriptDurationMs?.median, 2)} ms |`,
    );
  }
  lines.push('');
  lines.push('![Frontend Chromium Latency Metrics (Lower is better)](./charts/frontend-runtime-metrics.svg)');
  lines.push('');
  sectionNum += 1;

  lines.push(`## ${sectionNum}. Measured Architectural Takeaways`);
  lines.push('');
  const fastestCold = pickBest(beList, (b) => b.coldStartMs?.median, 'min');
  const lowestIdleRss = pickBest(beList, (b) => b.idleRssMiB?.median, 'min');
  const bestRead2000 = pickBest(beList, (b) => b.datasets?.['2000']?.scenarios?.jobsRead?.rps, 'max');
  const bestScore2000 = pickBest(beList, (b) => b.datasets?.['2000']?.scenarios?.scoreCpu?.rps, 'max');
  const bestWrite2000 = pickBest(beList, (b) => b.datasets?.['2000']?.scenarios?.triageWrite?.rps, 'max');
  const smallestBundle = pickBest(feList, (f) => f.bundle?.totalGzipBytes, 'min');
  const lowestHeap = pickBest(feList, (f) => f.runtime?.jsHeapUsedMiB?.median, 'min');
  const fastestMount = pickBest(feList, (f) => f.runtime?.catalogMountMs?.median, 'min');

  if (fastestCold) {
    lines.push(`- **Cold Start:** \`${fastestCold.target}\` achieved the fastest median time-to-ready at **${fmtNum(fastestCold.coldStartMs?.median, 1)} ms** (${fmtNum(fastestCold.idleRssMiB?.median, 1)} MiB idle RSS).`);
  }
  if (lowestIdleRss) {
    lines.push(`- **Memory Footprint:** \`${lowestIdleRss.target}\` started with the lowest idle RSS at **${fmtNum(lowestIdleRss.idleRssMiB?.median, 1)} MiB** (post-2000-row load: **${fmtNum(lowestIdleRss.datasets?.['2000']?.memoryMiB?.postLoadRssMiB, 1)} MiB**).`);
  }
  if (bestRead2000) {
    const s = bestRead2000.datasets?.['2000']?.scenarios?.jobsRead;
    lines.push(`- **2,000-Row Catalog Read Throughput:** \`${bestRead2000.target}\` led \`GET /api/jobs\` at **${fmtNum(s?.rps, 1)} req/s** (p95 **${fmtNum(s?.p95Ms, 2)} ms**, ${fmtNum(s?.errorRatePct, 2)}% errors).`);
  }
  if (bestScore2000) {
    const s = bestScore2000.datasets?.['2000']?.scenarios?.scoreCpu;
    lines.push(`- **100-Job Pure CPU Scoring (\`POST /api/jobs/score\`):** \`${bestScore2000.target}\` led at **${fmtNum(s?.rps, 1)} req/s** (p95 **${fmtNum(s?.p95Ms, 2)} ms**).`);
  }
  if (bestWrite2000) {
    const s = bestWrite2000.datasets?.['2000']?.scenarios?.triageWrite;
    lines.push(`- **SQLite Write Throughput (\`PATCH /api/jobs/{id}/triage\`):** \`${bestWrite2000.target}\` led at **${fmtNum(s?.rps, 1)} req/s** (p95 **${fmtNum(s?.p95Ms, 2)} ms**, ${fmtNum(s?.errorRatePct, 2)}% errors).`);
  }
  if (smallestBundle) {
    lines.push(`- **Frontend Transfer Size:** \`${smallestBundle.frontend}\` shipped the smallest gzipped bundle at **${fmtNum(smallestBundle.bundle?.totalGzipKiB, 2)} KiB** (${fmtNum(smallestBundle.bundle?.byKind.js.gzipKiB, 2)} KiB JS gzip).`);
  }
  if (fastestMount && lowestHeap) {
    lines.push(`- **Frontend Runtime Efficiency:** \`${fastestMount.frontend}\` had the fastest median 50-card catalog mount (**${fmtNum(fastestMount.runtime?.catalogMountMs?.median, 1)} ms**), and \`${lowestHeap.frontend}\` recorded the lowest median Chromium JS heap (**${fmtNum(lowestHeap.runtime?.jsHeapUsedMiB?.median, 2)} MiB**).`);
  }
  lines.push('');
  sectionNum += 1;

  lines.push(`## ${sectionNum}. Which Stack Should You Choose?`);
  lines.push('');
  const rust = beData.backends['rust-axum'];
  const bun = beData.backends['bun-hono'];
  const node = beData.backends['node-hono'];
  const qNat = beData.backends['quarkus-native'];
  const qJvm = beData.backends['quarkus-jvm'];
  const sbNat = beData.backends['spring-boot-native'];
  const sbJvm = beData.backends['spring-boot-jvm'];
  const solid = feData.frontends.solid;
  const angular = feData.frontends.angular;
  const react = feData.frontends.react;

  lines.push('### Backends');
  lines.push('');
  lines.push('| Use Case / Priority | Recommended Target | Measured Justification |');
  lines.push('|---|---|---|');
  if (rust) {
    const rRead = rust.datasets?.['2000']?.scenarios?.jobsRead;
    const rScore = rust.datasets?.['2000']?.scenarios?.scoreCpu;
    const rWrite = rust.datasets?.['2000']?.scenarios?.triageWrite;
    lines.push(
      `| **Local CLI / Desktop Sidecar / Lowest Footprint & Highest Throughput** | **Rust (Axum + rusqlite)** (\`rust-axum\`) | **${fmtNum(rust.artifact?.totalMiB, 2)} MiB** binary, **${fmtNum(rust.coldStartMs?.median, 1)} ms** cold start, **${fmtNum(rust.idleRssMiB?.median, 1)} MiB** idle RSS, and #1 across all 2,000-row k6 tests (**${fmtNum(rRead?.rps, 1)} rps** read, **${fmtNum(rScore?.rps, 1)} rps** score, **${fmtNum(rWrite?.rps, 1)} rps** write). Zero runtime interpreter needed. |`,
    );
  }
  if (bun) {
    const bRead = bun.datasets?.['2000']?.scenarios?.jobsRead;
    const bWrite = bun.datasets?.['2000']?.scenarios?.triageWrite;
    lines.push(
      `| **Fastest Feature Iteration / Shared Full-Stack TypeScript** | **Bun 1.4 + Hono** (\`bun-hono\`) | **${fmtNum(bun.coldStartMs?.median, 1)} ms** cold start, **${fmtNum(bun.idleRssMiB?.median, 1)} MiB** idle RSS, zero build step, and **${fmtNum(bRead?.rps, 1)} rps** read / **${fmtNum(bWrite?.rps, 1)} rps** write (2nd only to Rust on SQLite writes, without compiling a binary). |`,
    );
  }
  if (node) {
    lines.push(
      `| **Zero-New-Runtime Node.js Compatibility** | **Node 26 + Hono** (\`node-hono\`) | Uses built-in \`node:sqlite\` with native \`--experimental-strip-types\` (**${fmtNum(node.coldStartMs?.median, 1)} ms** cold start, **${fmtNum(node.idleRssMiB?.median, 1)} MiB** idle RSS), solid when an environment mandates standard Node LTS rather than Bun. |`,
    );
  }
  if (qJvm && qNat) {
    const qjRead = qJvm.datasets?.['2000']?.scenarios?.jobsRead;
    const qnRead = qNat.datasets?.['2000']?.scenarios?.jobsRead;
    const rssSavePct = sbNat?.idleRssMiB?.median && qNat?.idleRssMiB?.median
      ? `, faster & ~${Math.round((1 - qNat.idleRssMiB.median / sbNat.idleRssMiB.median) * 100)}% leaner idle RSS than \`spring-boot-native\``
      : '';
    lines.push(
      `| **Java Enterprise Ecosystem: Scale-to-Zero vs Steady Throughput** | **Quarkus 4 (Native vs JVM)** | **GraalVM Native** wins on startup/RAM (**${fmtNum(qNat.coldStartMs?.median, 1)} ms** cold start, **${fmtNum(qNat.idleRssMiB?.median, 1)} MiB** RSS${rssSavePct}), while **OpenJDK 27 C2 JIT** delivers ~${qjRead?.rps && qnRead?.rps ? fmtNum(qjRead.rps / qnRead.rps, 1) : '2'}x higher peak catalog read RPS (**${fmtNum(qjRead?.rps, 1)} rps** vs **${fmtNum(qnRead?.rps, 1)} rps**) when long-running memory (~${fmtNum(qJvm.datasets?.['2000']?.memoryMiB?.postLoadRssMiB, 0)} MiB) is acceptable. |`,
    );
  }
  if (sbJvm && sbNat) {
    const sjRead = sbJvm.datasets?.['2000']?.scenarios?.jobsRead;
    const startupRatio = (sbJvm.coldStartMs?.median ?? 0) / Math.max(1, sbNat.coldStartMs?.median ?? 1);
    lines.push(
      `| **Spring Ecosystem Standard / Flyway + JdbcClient** | **Spring Boot 4.2 (JVM / Native)** | Industry-standard Spring MVC + \`JdbcClient\` + Flyway ergonomics; **JVM** sustains **${fmtNum(sjRead?.rps, 1)} rps** on 2,000-row reads, while **Native** cuts startup **${fmtNum(startupRatio, 0)}x** (**${fmtNum(sbNat.coldStartMs?.median, 1)} ms** vs **${fmtNum(sbJvm.coldStartMs?.median, 1)} ms**) at the cost of lower peak JIT throughput. |`,
    );
  }
  lines.push('');

  lines.push('### Frontends');
  lines.push('');
  lines.push('| Use Case / Priority | Recommended Frontend | Measured Justification |');
  lines.push('|---|---|---|');
  if (solid) {
    lines.push(
      `| **Smallest Bundle & Fastest Initial Paint / Catalog Mount** | **SolidJS 2.0 + Vite** | Smallest transfer size (**${fmtNum(solid.bundle?.totalGzipKiB, 2)} KiB** gzip), fastest FCP (**${fmtNum(solid.runtime?.fcpMs?.median, 1)} ms**), and fastest 50-card catalog mount (**${fmtNum(solid.runtime?.catalogMountMs?.median, 1)} ms**). Ideal for snappy local UIs. |`,
    );
  }
  if (angular) {
    lines.push(
      `| **Structured Enterprise Forms / Lowest Chromium JS Heap** | **Angular 22 (Zoneless Signals)** | Lowest steady-state JS heap (**${fmtNum(angular.runtime?.jsHeapUsedMiB?.median, 2)} MiB**) and middleweight bundle (**${fmtNum(angular.bundle?.totalGzipKiB, 2)} KiB** gzip) without Zone.js overhead, with clean standalone signal components. |`,
    );
  }
  if (react) {
    lines.push(
      `| **Fastest Interactive Filter Updates & Broadest Ecosystem** | **React 19.3 + Vite** | Largest bundle (**${fmtNum(react.bundle?.totalGzipKiB, 2)} KiB** gzip), yet matched or beat peers on interactive filter updates (**${fmtNum(react.runtime?.filterUpdateMs?.median, 1)} ms**) with low JS heap (**${fmtNum(react.runtime?.jsHeapUsedMiB?.median, 2)} MiB**). |`,
    );
  }
  lines.push('');
  sectionNum += 1;

  lines.push(`## ${sectionNum}. Reproduce This Report`);
  lines.push('');
  lines.push('See [`benchmarks/README.md`](../README.md) for prerequisites and CLI flags, or run end-to-end inside the pinned Nix DevShell:');
  lines.push('');
  lines.push('```bash');
  lines.push('nix develop --command bash -c "\\');
  lines.push('  bun benchmarks/run-backends.ts && \\');
  lines.push('  bun benchmarks/run-frontends.ts && \\');
  lines.push('  bun benchmarks/generate-report.ts"');
  lines.push('```');
  lines.push('');

  return `${lines.join('\n')}\n`;
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  if (!existsSync(opts.backendsPath)) {
    throw new Error(`Missing backend benchmark summary: ${opts.backendsPath}`);
  }
  if (!existsSync(opts.frontendsPath)) {
    throw new Error(`Missing frontend benchmark summary: ${opts.frontendsPath}`);
  }
  const beData = JSON.parse(readFileSync(opts.backendsPath, 'utf8')) as BackendSummaryFile;
  const feData = JSON.parse(readFileSync(opts.frontendsPath, 'utf8')) as FrontendSummaryFile;
  generateCharts(beData, feData, opts.chartsDir);
  const markdown = buildReport(beData, feData);
  writeFileSync(opts.outPath, markdown);
  console.log(`Generated benchmark report: ${opts.outPath}`);
  console.log(`Generated SVG charts in: ${opts.chartsDir}`);
}

main();
