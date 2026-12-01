#!/usr/bin/env bun
/**
 * Reproducible frontend benchmark runner across all 3 job-workbench UIs:
 *   react (React 19.3.1), solid (SolidJS 2.0.4), angular (Angular 22.3.x)
 *
 * Measures:
 *   1. Production bundle raw & gzipped byte sizes (.js, .css, .html, other, total)
 *   2. Cold Chromium headless runtime metrics against a fixed local node-hono API:
 *      - FCP (First Contentful Paint) & DOMContentLoaded
 *      - Catalog initial mount time (navigation -> 50 job-card nodes rendered)
 *      - Filter update latency (Tech sector click -> /api/jobs response + DOM settled)
 *      - Filter reset latency (Reset button click -> 50 cards rendered + frame)
 *      - CDP JSHeapUsedSize, JSHeapTotalSize, Nodes, ScriptDuration
 */

import { chromium, type Browser } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import os from 'node:os';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const SEED_SCRIPT = join(REPO_ROOT, 'db/seed/generate_dataset.ts');
const TODAY_ISO = '2026-12-01';
const ALL_FRONTENDS = ['react', 'solid', 'angular'] as const;

type FrontendKey = (typeof ALL_FRONTENDS)[number];

interface FrontendBenchCliOptions {
  frontends: FrontendKey[];
  runs: number;
  outPath: string;
}

interface StatSummary {
  count: number;
  min: number | null;
  median: number | null;
  mean: number | null;
  max: number | null;
  samples: Array<number | null>;
}

interface FileSizeEntry {
  path: string;
  kind: 'js' | 'css' | 'html' | 'other';
  rawBytes: number;
  gzipBytes: number;
  rawKiB: number | null;
  gzipKiB: number | null;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function parseArgs(argv: string[]): FrontendBenchCliOptions {
  const opts: FrontendBenchCliOptions = {
    frontends: [...ALL_FRONTENDS],
    runs: 5,
    outPath: join(__dirname, 'results/frontends-summary.json'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--frontends' && i + 1 < argv.length) {
      const parsed = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
      for (const f of parsed) {
        if (!(ALL_FRONTENDS as readonly string[]).includes(f)) {
          throw new Error(`Unsupported frontend: ${f}. Allowed: ${ALL_FRONTENDS.join(', ')}`);
        }
      }
      opts.frontends = parsed as FrontendKey[];
    } else if (arg === '--runs' && i + 1 < argv.length) {
      opts.runs = Number(argv[++i]);
    } else if (arg === '--out' && i + 1 < argv.length) {
      opts.outPath = resolve(REPO_ROOT, argv[++i]);
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: bun benchmarks/run-frontends.ts [--frontends react,solid,angular] [--runs 5] [--out path]');
      process.exit(0);
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  if (!Number.isInteger(opts.runs) || opts.runs < 1) throw new Error('--runs must be >= 1');
  return opts;
}

function round(n: number | null | undefined, digits = 2): number | null {
  if (n === null || n === undefined || !Number.isFinite(n)) return null;
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

function summarizeNumbers(values: number[]): StatSummary {
  if (!values || values.length === 0) {
    return { count: 0, min: null, median: null, mean: null, max: null, samples: [] };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const mean = sorted.reduce((acc, v) => acc + v, 0) / sorted.length;
  return {
    count: sorted.length,
    min: round(sorted[0]),
    median: round(median),
    mean: round(mean),
    max: round(sorted[sorted.length - 1]),
    samples: values.map((v) => round(v)),
  };
}

function resolveDistDir(frontend: FrontendKey): string {
  if (frontend === 'react') return join(REPO_ROOT, 'frontends/react-app/dist');
  if (frontend === 'solid') return join(REPO_ROOT, 'frontends/solid-app/dist');
  return join(REPO_ROOT, 'frontends/angular-app/dist/browser');
}

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out.sort();
}

function measureBundle(frontend: FrontendKey) {
  const distDir = resolveDistDir(frontend);
  if (!existsSync(join(distDir, 'index.html'))) {
    throw new Error(`Missing production build at ${distDir}. Run npm run build:frontends first.`);
  }

  const groups: Record<'js' | 'css' | 'html' | 'other', { rawBytes: number; gzipBytes: number; files: number }> = {
    js: { rawBytes: 0, gzipBytes: 0, files: 0 },
    css: { rawBytes: 0, gzipBytes: 0, files: 0 },
    html: { rawBytes: 0, gzipBytes: 0, files: 0 },
    other: { rawBytes: 0, gzipBytes: 0, files: 0 },
  };
  const files: FileSizeEntry[] = [];

  for (const filePath of walkFiles(distDir)) {
    const ext = extname(filePath).toLowerCase();
    if (ext === '.map' || ext === '.gz' || ext === '.br') continue;
    const buf = readFileSync(filePath);
    const rawBytes = buf.length;
    const gzipBytes = gzipSync(buf, { level: 9 }).length;
    const rel = relative(distDir, filePath);

    let bucket: 'js' | 'css' | 'html' | 'other' = 'other';
    if (ext === '.js' || ext === '.mjs') bucket = 'js';
    else if (ext === '.css') bucket = 'css';
    else if (ext === '.html') bucket = 'html';

    groups[bucket].rawBytes += rawBytes;
    groups[bucket].gzipBytes += gzipBytes;
    groups[bucket].files += 1;
    files.push({
      path: rel,
      kind: bucket,
      rawBytes,
      gzipBytes,
      rawKiB: round(rawBytes / 1024, 2),
      gzipKiB: round(gzipBytes / 1024, 2),
    });
  }

  const totalRawBytes = groups.js.rawBytes + groups.css.rawBytes + groups.html.rawBytes + groups.other.rawBytes;
  const totalGzipBytes = groups.js.gzipBytes + groups.css.gzipBytes + groups.html.gzipBytes + groups.other.gzipBytes;

  return {
    distDir: relative(REPO_ROOT, distDir),
    totalRawBytes,
    totalGzipBytes,
    totalRawKiB: round(totalRawBytes / 1024, 2),
    totalGzipKiB: round(totalGzipBytes / 1024, 2),
    byKind: {
      js: { ...groups.js, rawKiB: round(groups.js.rawBytes / 1024, 2), gzipKiB: round(groups.js.gzipBytes / 1024, 2) },
      css: { ...groups.css, rawKiB: round(groups.css.rawBytes / 1024, 2), gzipKiB: round(groups.css.gzipBytes / 1024, 2) },
      html: { ...groups.html, rawKiB: round(groups.html.rawBytes / 1024, 2), gzipKiB: round(groups.html.gzipBytes / 1024, 2) },
      other: { ...groups.other, rawKiB: round(groups.other.rawBytes / 1024, 2), gzipKiB: round(groups.other.gzipBytes / 1024, 2) },
    },
    files,
  };
}

async function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const srv = createNetServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolvePort(port)));
    });
  });
}

async function startStaticServer(rootDir: string): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const rel = reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '');
    const candidate = resolve(rootDir, rel);
    const safePath =
      candidate.startsWith(rootDir) && existsSync(candidate) && statSync(candidate).isFile()
        ? candidate
        : join(rootDir, 'index.html');
    const ext = extname(safePath);
    res.writeHead(200, {
      'content-type': MIME_TYPES[ext] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(readFileSync(safePath));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

async function waitForReady(baseUrl: string, child: ChildProcess, logs: string[]): Promise<void> {
  const deadline = Date.now() + 20_000;
  let lastErr = '';
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`node-hono exited with ${child.exitCode}.\n${logs.join('')}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health/ready`);
      if (res.status === 200) {
        await res.arrayBuffer();
        return;
      }
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/health/ready (${lastErr}).\n${logs.join('')}`);
}

async function stopProcess(child: ChildProcess | null | undefined): Promise<void> {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  const exited = await Promise.race([
    new Promise<boolean>((r) => child.once('exit', () => r(true))),
    new Promise<boolean>((r) => setTimeout(() => r(false), 5000)),
  ]);
  if (!exited && child.exitCode === null) {
    child.kill('SIGKILL');
    await new Promise<void>((r) => child.once('exit', () => r()));
  }
}

async function measureFrontendRuntime(
  browser: Browser,
  frontend: FrontendKey,
  apiBaseUrl: string,
  runs: number,
) {
  const feServer = await startStaticServer(resolveDistDir(frontend));
  const url = `${feServer.url}/?api=${encodeURIComponent(apiBaseUrl)}`;

  const fcpSamples: number[] = [];
  const dclSamples: number[] = [];
  const mountSamples: number[] = [];
  const filterUpdateSamples: number[] = [];
  const resetFiltersSamples: number[] = [];
  const heapUsedSamples: number[] = [];
  const heapTotalSamples: number[] = [];
  const domNodesSamples: number[] = [];
  const scriptDurationSamples: number[] = [];

  try {
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await page.goto(url);
      await page.waitForSelector('[data-testid="job-card"]', { timeout: 15_000 });
      await context.close();
    }

    for (let i = 0; i < runs; i += 1) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Performance.enable');

      try {
        const navStart = performance.now();
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
          () => document.querySelectorAll('[data-testid="job-card"]').length >= 50,
          null,
          { timeout: 15_000 },
        );
        await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
        const catalogMountMs = performance.now() - navStart;

        const paintInfo = await page.evaluate(() => {
          const paints = performance.getEntriesByType('paint');
          const fcp = paints.find((p) => p.name === 'first-contentful-paint');
          const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
          return {
            fcpMs: fcp ? fcp.startTime : null,
            domContentLoadedMs: nav ? nav.domContentLoadedEventEnd : null,
          };
        });

        const filterBtn = page.getByTestId('filter-sector-Tech');
        const tFilterStart = performance.now();
        const filterRespPromise = page.waitForResponse(
          (res) => res.url().includes('/api/jobs') && res.url().includes('sector=Tech') && res.status() === 200,
        );
        await filterBtn.click();
        await filterRespPromise;
        await page.waitForFunction(
          () => {
            const btn = document.querySelector('[data-testid="filter-sector-Tech"]');
            return Boolean(btn && btn.classList.contains('btn-active'));
          },
          null,
          { timeout: 10_000 },
        );
        await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
        const filterUpdateMs = performance.now() - tFilterStart;

        const resetBtn = page.getByTestId('btn-reset-filters');
        const tResetStart = performance.now();
        const resetRespPromise = page.waitForResponse(
          (res) => res.url().includes('/api/jobs') && res.status() === 200,
        );
        await resetBtn.click();
        await resetRespPromise;
        await page.waitForFunction(
          () => document.querySelectorAll('[data-testid="job-card"]').length >= 50,
          null,
          { timeout: 10_000 },
        );
        await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
        const resetFiltersMs = performance.now() - tResetStart;

        const cdpPerf = (await cdp.send('Performance.getMetrics')) as {
          metrics: Array<{ name: string; value: number }>;
        };
        const metricMap = Object.fromEntries(cdpPerf.metrics.map((m) => [m.name, m.value]));

        if (paintInfo.fcpMs !== null) fcpSamples.push(paintInfo.fcpMs);
        if (paintInfo.domContentLoadedMs !== null) dclSamples.push(paintInfo.domContentLoadedMs);
        mountSamples.push(catalogMountMs);
        filterUpdateSamples.push(filterUpdateMs);
        resetFiltersSamples.push(resetFiltersMs);
        if (Number.isFinite(metricMap.JSHeapUsedSize)) {
          heapUsedSamples.push(metricMap.JSHeapUsedSize / (1024 * 1024));
        }
        if (Number.isFinite(metricMap.JSHeapTotalSize)) {
          heapTotalSamples.push(metricMap.JSHeapTotalSize / (1024 * 1024));
        }
        if (Number.isFinite(metricMap.Nodes)) {
          domNodesSamples.push(metricMap.Nodes);
        }
        if (Number.isFinite(metricMap.ScriptDuration)) {
          scriptDurationSamples.push(metricMap.ScriptDuration * 1000);
        }
      } finally {
        await cdp.detach().catch(() => {});
        await context.close();
      }
    }
  } finally {
    await feServer.close();
  }

  return {
    fcpMs: summarizeNumbers(fcpSamples),
    domContentLoadedMs: summarizeNumbers(dclSamples),
    catalogMountMs: summarizeNumbers(mountSamples),
    filterUpdateMs: summarizeNumbers(filterUpdateSamples),
    resetFiltersMs: summarizeNumbers(resetFiltersSamples),
    jsHeapUsedMiB: summarizeNumbers(heapUsedSamples),
    jsHeapTotalMiB: summarizeNumbers(heapTotalSamples),
    domNodes: summarizeNumbers(domNodesSamples),
    scriptDurationMs: summarizeNumbers(scriptDurationSamples),
  };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  mkdirSync(dirname(opts.outPath), { recursive: true });

  const workDir = mkdtempSync(join(os.tmpdir(), 'jw-fe-bench-'));
  const dbPath = join(workDir, 'workbench-500.db');
  const dataDir = join(workDir, 'data');
  mkdirSync(join(dataDir, 'resumes'), { recursive: true });
  mkdirSync(join(dataDir, 'evidence'), { recursive: true });
  mkdirSync(join(dataDir, 'output/workforce-australia'), { recursive: true });
  for (const rFile of [
    'Resume_Tech.pdf',
    'Resume_IT_Support.pdf',
    'Resume_Retail_Admin.pdf',
  ]) {
    writeFileSync(join(dataDir, 'resumes', rFile), `%PDF-1.4\n% ${rFile}\n%%EOF\n`);
  }

  execFileSync('bun', [SEED_SCRIPT, '--count', '500', '--seed', '42', '--today', TODAY_ISO, '--out', dbPath], {
    stdio: 'pipe',
  });

  const apiPort = await getFreePort();
  const apiUrl = `http://127.0.0.1:${apiPort}`;
  const logs: string[] = [];
  const backendProc = spawn(
    'node',
    ['--experimental-strip-types', join(REPO_ROOT, 'backends/ts-hono-app/src/node-server.ts')],
    {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        WORKBENCH_HOST: '127.0.0.1',
        WORKBENCH_PORT: String(apiPort),
        WORKBENCH_DB_PATH: dbPath,
        WORKBENCH_DATA_DIR: dataDir,
        WORKBENCH_PROFILE_DIR: join(REPO_ROOT, 'profiles/example'),
        WORKBENCH_SEEK_BASE_URL: 'http://127.0.0.1:9/seek',
        WORKBENCH_TODAY: TODAY_ISO,
        WORKBENCH_RUNTIME_NAME: 'node-hono',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  backendProc.stdout?.on('data', (d: Buffer) => logs.push(d.toString()));
  backendProc.stderr?.on('data', (d: Buffer) => logs.push(d.toString()));

  let browser: Browser | undefined;
  try {
    await waitForReady(apiUrl, backendProc, logs);

    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    const chromiumVersion = browser.version();

    const frontends: Record<string, unknown> = {};
    for (const fe of opts.frontends) {
      console.log(`\n=== Benchmarking frontend: ${fe} ===`);
      const bundle = measureBundle(fe);
      console.log(
        `  Bundle total: ${bundle.totalRawKiB} KiB raw / ${bundle.totalGzipKiB} KiB gzip ` +
          `(JS: ${bundle.byKind.js.rawKiB} KiB raw / ${bundle.byKind.js.gzipKiB} KiB gzip)`,
      );

      const runtime = await measureFrontendRuntime(browser, fe, apiUrl, opts.runs);
      console.log(
        `  Runtime median (${opts.runs} runs): FCP=${runtime.fcpMs.median}ms | ` +
          `mount=${runtime.catalogMountMs.median}ms | filter=${runtime.filterUpdateMs.median}ms | ` +
          `heap=${runtime.jsHeapUsedMiB.median} MiB | nodes=${runtime.domNodes.median}`,
      );

      frontends[fe] = {
        frontend: fe,
        bundle,
        runtime,
      };
    }

    const summary = {
      schemaVersion: 1,
      capturedAt: new Date().toISOString(),
      config: {
        frontends: opts.frontends,
        runs: opts.runs,
        datasetRows: 500,
        backendRuntime: 'node-hono',
        chromiumVersion,
      },
      frontends,
    };

    writeFileSync(opts.outPath, `${JSON.stringify(summary, null, 2)}\n`);
    console.log(`\nWrote frontend benchmark summary: ${opts.outPath}`);
  } finally {
    if (browser) await browser.close();
    await stopProcess(backendProc);
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
