#!/usr/bin/env bun
/**
 * Reproducible backend benchmark runner across all 7 job-workbench targets:
 *   node-hono, bun-hono, spring-boot-jvm, spring-boot-native, quarkus-jvm, quarkus-native, rust-axum
 *
 * Measures:
 *   1. Artifact / deployment size on disk
 *   2. Cold start latency (process spawn -> HTTP 200 /health/ready) + idle RSS (VmRSS)
 *   3. Post-warmup k6 load throughput & p50/p95/p99 latency + post-load/peak RSS
 *      across deterministic 500-row and 2000-row SQLite datasets
 */

import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const SEED_SCRIPT = join(REPO_ROOT, 'db/seed/generate_dataset.ts');
const VECTORS_PATH = join(REPO_ROOT, 'contracts/fixtures/scoring-vectors.json');
const K6_DIR = join(__dirname, 'k6');
const RAW_RESULTS_DIR = join(__dirname, 'results/raw');
const TODAY_ISO = '2026-12-01';

const ALL_TARGETS = [
  'node-hono',
  'bun-hono',
  'spring-boot-jvm',
  'spring-boot-native',
  'quarkus-jvm',
  'quarkus-native',
  'rust-axum',
] as const;

type BackendTarget = (typeof ALL_TARGETS)[number];

interface BackendBenchCliOptions {
  targets: BackendTarget[];
  sizes: number[];
  coldRuns: number;
  k6Duration: string;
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

interface ArtifactInfo {
  kind: string;
  srcBytes?: number;
  depsBytes?: number;
  totalBytes: number;
  primaryMiB: number | null;
  totalMiB: number | null;
}

interface LaunchSpec {
  cmd: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

interface DatasetSpec {
  dbPath: string;
  idsPath: string;
}

interface K6ScenarioResult {
  vus: number;
  duration: string;
  requests: number;
  rps: number | null;
  errorRatePct: number | null;
  avgMs: number | null;
  p50Ms: number | null;
  p90Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
  maxMs: number | null;
}

interface SizeLoadResult {
  datasetRows: number;
  memoryMiB: {
    preLoadRssMiB: number | null;
    postLoadRssMiB: number | null;
    peakRssMiB: number | null;
  };
  scenarios: {
    jobsRead: K6ScenarioResult;
    scoreCpu: K6ScenarioResult;
    triageWrite: K6ScenarioResult;
  };
}

interface GoldenScoreCase {
  entry: {
    url: string;
    portal: string;
    seekId?: string | null;
    company: string;
    role: string;
    location: string;
    workType: string;
    posted: string;
    closes: string;
    rawMeta: string;
  };
  jdInfo?: {
    salaryLabel?: string;
    teaser?: string;
    bulletPoints?: string[];
    classification?: string;
    subclassification?: string;
    workArrangement?: string;
    locationLabel?: string;
    resolvedLocation?: string;
    fitScore?: number | null;
    ofertaScore?: number | null;
    jdSummary?: string;
    closed?: boolean;
    licenceRisk?: boolean | null;
    source?: string;
  };
}

function parseArgs(argv: string[]): BackendBenchCliOptions {
  const opts: BackendBenchCliOptions = {
    targets: [...ALL_TARGETS],
    sizes: [500, 2000],
    coldRuns: 5,
    k6Duration: '10s',
    outPath: join(__dirname, 'results/backends-summary.json'),
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--targets' && i + 1 < argv.length) {
      const parsed = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
      for (const t of parsed) {
        if (!(ALL_TARGETS as readonly string[]).includes(t)) {
          throw new Error(`Unsupported target: ${t}. Allowed: ${ALL_TARGETS.join(', ')}`);
        }
      }
      opts.targets = parsed as BackendTarget[];
    } else if (arg === '--sizes' && i + 1 < argv.length) {
      opts.sizes = argv[++i]
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
    } else if (arg === '--cold-runs' && i + 1 < argv.length) {
      opts.coldRuns = Number(argv[++i]);
    } else if (arg === '--k6-duration' && i + 1 < argv.length) {
      opts.k6Duration = String(argv[++i]);
    } else if (arg === '--out' && i + 1 < argv.length) {
      opts.outPath = resolve(REPO_ROOT, argv[++i]);
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: bun benchmarks/run-backends.ts [--targets csv] [--sizes 500,2000] [--cold-runs 5] [--k6-duration 10s] [--out path]',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  if (opts.sizes.length === 0) throw new Error('--sizes must contain at least one positive integer');
  if (!Number.isInteger(opts.coldRuns) || opts.coldRuns < 1) throw new Error('--cold-runs must be >= 1');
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

function dirSizeBytes(dirPath: string): number {
  if (!existsSync(dirPath)) return 0;
  let total = 0;
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const full = join(dirPath, entry.name);
    if (entry.isSymbolicLink()) {
      const st = statSync(full);
      if (st.isFile()) total += st.size;
      else if (st.isDirectory()) total += dirSizeBytes(full);
    } else if (entry.isDirectory()) {
      total += dirSizeBytes(full);
    } else if (entry.isFile()) {
      total += lstatSync(full).size;
    }
  }
  return total;
}

function findFirstMatch(dir: string, predicate: (name: string) => boolean): string | null {
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir)) {
    if (predicate(name)) return join(dir, name);
  }
  return null;
}

function measureArtifacts(): Record<BackendTarget, ArtifactInfo> {
  const tsDir = join(REPO_ROOT, 'backends/ts-hono-app');
  const springTarget = join(REPO_ROOT, 'backends/spring-boot-app/target');
  const quarkusTarget = join(REPO_ROOT, 'backends/quarkus-app/target');

  const tsSrcBytes = dirSizeBytes(join(tsDir, 'src'));
  const tsDepsBytes = dirSizeBytes(join(tsDir, 'node_modules'));
  const springJar = findFirstMatch(
    springTarget,
    (n) => n.endsWith('.jar') && !n.endsWith('.jar.original') && !n.includes('sources'),
  );
  const springNative = findFirstMatch(
    springTarget,
    (n) => (n === 'spring-boot-app' || n === 'job-workbench-spring') && !n.includes('.'),
  );
  const quarkusAppDir = join(quarkusTarget, 'quarkus-app');
  const quarkusNative = findFirstMatch(quarkusTarget, (n) => n.endsWith('-runner'));
  const rustBinary = join(REPO_ROOT, 'backends/rust-axum-app/target/release/job-workbench-rust');

  const toMiB = (bytes: number): number | null => round(bytes / (1024 * 1024), 2);

  const springJarBytes = springJar ? statSync(springJar).size : 0;
  const springNativeBytes = springNative ? statSync(springNative).size : 0;
  const quarkusJvmBytes = dirSizeBytes(quarkusAppDir);
  const quarkusNativeBytes = quarkusNative ? statSync(quarkusNative).size : 0;
  const rustBinaryBytes = existsSync(rustBinary) ? statSync(rustBinary).size : 0;

  return {
    'node-hono': {
      kind: 'ts-source+deps',
      srcBytes: tsSrcBytes,
      depsBytes: tsDepsBytes,
      totalBytes: tsSrcBytes + tsDepsBytes,
      primaryMiB: toMiB(tsSrcBytes),
      totalMiB: toMiB(tsSrcBytes + tsDepsBytes),
    },
    'bun-hono': {
      kind: 'ts-source+deps',
      srcBytes: tsSrcBytes,
      depsBytes: tsDepsBytes,
      totalBytes: tsSrcBytes + tsDepsBytes,
      primaryMiB: toMiB(tsSrcBytes),
      totalMiB: toMiB(tsSrcBytes + tsDepsBytes),
    },
    'spring-boot-jvm': {
      kind: 'fat-jar',
      totalBytes: springJarBytes,
      primaryMiB: toMiB(springJarBytes),
      totalMiB: toMiB(springJarBytes),
    },
    'spring-boot-native': {
      kind: 'native-elf',
      totalBytes: springNativeBytes,
      primaryMiB: toMiB(springNativeBytes),
      totalMiB: toMiB(springNativeBytes),
    },
    'quarkus-jvm': {
      kind: 'fast-jar-dir',
      totalBytes: quarkusJvmBytes,
      primaryMiB: toMiB(quarkusJvmBytes),
      totalMiB: toMiB(quarkusJvmBytes),
    },
    'quarkus-native': {
      kind: 'native-elf',
      totalBytes: quarkusNativeBytes,
      primaryMiB: toMiB(quarkusNativeBytes),
      totalMiB: toMiB(quarkusNativeBytes),
    },
    'rust-axum': {
      kind: 'native-elf',
      totalBytes: rustBinaryBytes,
      primaryMiB: toMiB(rustBinaryBytes),
      totalMiB: toMiB(rustBinaryBytes),
    },
  };
}

function captureCommandVersion(cmd: string, args: string[]): string {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      .trim()
      .split('\n')[0];
  } catch (err) {
    const e = err as { stdout?: Buffer | string; stderr?: Buffer | string };
    const out = `${e.stdout || ''}${e.stderr || ''}`.trim();
    return out ? out.split('\n')[0] : 'unavailable';
  }
}

function captureEnvironment() {
  const cpus = os.cpus();
  return {
    capturedAt: new Date().toISOString(),
    os: `${os.type()} ${os.release()} (${os.arch()})`,
    kernel: captureCommandVersion('uname', ['-sr']),
    cpuModel: cpus[0]?.model || 'unknown',
    logicalCores: cpus.length,
    totalRamGiB: round(os.totalmem() / (1024 ** 3), 2),
    tools: {
      node: captureCommandVersion('node', ['-v']),
      bun: captureCommandVersion('bun', ['-v']),
      java: captureCommandVersion('java', ['--version']),
      nativeImage: captureCommandVersion('native-image', ['--version']),
      rustc: captureCommandVersion('rustc', ['--version']),
      cargo: captureCommandVersion('cargo', ['--version']),
      k6: captureCommandVersion('k6', ['version']),
      hyperfine: captureCommandVersion('hyperfine', ['--version']),
      typst: captureCommandVersion('typst', ['--version']),
      sqlite3: captureCommandVersion('sqlite3', ['--version']),
    },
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

function resolveLaunchSpec(
  target: BackendTarget,
  port: number,
  dbPath: string,
  dataDir: string,
  seekBaseUrl: string,
): LaunchSpec {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WORKBENCH_HOST: '127.0.0.1',
    WORKBENCH_PORT: String(port),
    WORKBENCH_DB_PATH: dbPath,
    WORKBENCH_DATA_DIR: dataDir,
    WORKBENCH_PROFILE_DIR: join(REPO_ROOT, 'profiles/example'),
    WORKBENCH_SEEK_BASE_URL: seekBaseUrl,
    WORKBENCH_TODAY: TODAY_ISO,
    WORKBENCH_RUNTIME_NAME: target,
  };

  const tsDir = join(REPO_ROOT, 'backends/ts-hono-app');
  const springTarget = join(REPO_ROOT, 'backends/spring-boot-app/target');
  const quarkusTarget = join(REPO_ROOT, 'backends/quarkus-app/target');

  switch (target) {
    case 'node-hono':
      return {
        cmd: 'node',
        args: ['--experimental-strip-types', join(tsDir, 'src/node-server.ts')],
        cwd: REPO_ROOT,
        env,
      };
    case 'bun-hono':
      return {
        cmd: 'bun',
        args: ['run', join(tsDir, 'src/bun-server.ts')],
        cwd: REPO_ROOT,
        env,
      };
    case 'spring-boot-jvm': {
      const jar = findFirstMatch(
        springTarget,
        (n) => n.endsWith('.jar') && !n.endsWith('.jar.original') && !n.includes('sources'),
      );
      if (!jar) throw new Error(`Spring Boot jar not found in ${springTarget}`);
      return {
        cmd: 'java',
        args: ['--enable-native-access=ALL-UNNAMED', '-Xmx256m', '-jar', jar],
        cwd: REPO_ROOT,
        env,
      };
    }
    case 'spring-boot-native': {
      const bin = findFirstMatch(
        springTarget,
        (n) => (n === 'spring-boot-app' || n === 'job-workbench-spring') && !n.includes('.'),
      );
      if (!bin) throw new Error(`Spring Boot native executable not found in ${springTarget}`);
      return { cmd: bin, args: [], cwd: REPO_ROOT, env };
    }
    case 'quarkus-jvm': {
      const runner = join(quarkusTarget, 'quarkus-app/quarkus-run.jar');
      if (!existsSync(runner)) throw new Error(`Quarkus runner not found at ${runner}`);
      return {
        cmd: 'java',
        args: ['--enable-native-access=ALL-UNNAMED', '-Xmx256m', '-jar', runner],
        cwd: REPO_ROOT,
        env,
      };
    }
    case 'quarkus-native': {
      const runner = findFirstMatch(quarkusTarget, (n) => n.endsWith('-runner'));
      if (!runner) throw new Error(`Quarkus native runner not found in ${quarkusTarget}`);
      return { cmd: runner, args: [], cwd: REPO_ROOT, env };
    }
    case 'rust-axum': {
      const bin = join(REPO_ROOT, 'backends/rust-axum-app/target/release/job-workbench-rust');
      if (!existsSync(bin)) throw new Error(`Rust Axum release binary not found at ${bin}`);
      return { cmd: bin, args: [], cwd: REPO_ROOT, env };
    }
  }
}

function readProcMemoryMiB(pid: number | undefined): { rssMiB: number | null; peakRssMiB: number | null } {
  if (!pid) return { rssMiB: null, peakRssMiB: null };
  try {
    const statusText = readFileSync(`/proc/${pid}/status`, 'utf8');
    const rssMatch = statusText.match(/^VmRSS:\s+(\d+)\s+kB$/m);
    const hwmMatch = statusText.match(/^VmHWM:\s+(\d+)\s+kB$/m);
    const rssKb = rssMatch ? Number(rssMatch[1]) : 0;
    const hwmKb = hwmMatch ? Number(hwmMatch[1]) : rssKb;
    return {
      rssMiB: round(rssKb / 1024, 2),
      peakRssMiB: round(hwmKb / 1024, 2),
    };
  } catch {
    return { rssMiB: null, peakRssMiB: null };
  }
}

async function waitForReadyFast(
  baseUrl: string,
  child: ChildProcess,
  logs: string[],
  startPerf: number,
): Promise<number> {
  const deadline = Date.now() + 30_000;
  let lastErr = '';
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Process exited early with code ${child.exitCode}.\n${logs.join('')}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health/ready`);
      if (res.status === 200) {
        const readyMs = performance.now() - startPerf;
        await res.arrayBuffer();
        return readyMs;
      }
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 5));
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

function prepareDataDir(dir: string): void {
  const resumesDir = join(dir, 'resumes');
  mkdirSync(resumesDir, { recursive: true });
  mkdirSync(join(dir, 'evidence'), { recursive: true });
  mkdirSync(join(dir, 'output/workforce-australia'), { recursive: true });
  for (const rFile of [
    'Resume_Tech.pdf',
    'Resume_IT_Support.pdf',
    'Resume_Retail_Admin.pdf',
  ]) {
    writeFileSync(join(resumesDir, rFile), `%PDF-1.4\n% ${rFile}\n%%EOF\n`);
  }
}

function buildFixtures(workDir: string, sizes: number[]): { scorePayloadPath: string; datasets: Record<number, DatasetSpec> } {
  const vectors = JSON.parse(readFileSync(VECTORS_PATH, 'utf8')) as {
    todayIso?: string;
    scoreCases: GoldenScoreCase[];
  };
  const baseCases = vectors.scoreCases.map((c) => ({
    url: c.entry.url,
    portal: c.entry.portal,
    seekId: c.entry.seekId ?? null,
    company: c.entry.company,
    role: c.entry.role,
    location: c.entry.location,
    workType: c.entry.workType,
    posted: c.entry.posted,
    closes: c.entry.closes,
    rawMeta: c.entry.rawMeta,
    intel: c.jdInfo
      ? {
          salaryLabel: c.jdInfo.salaryLabel ?? '',
          teaser: c.jdInfo.teaser ?? '',
          bulletPoints: c.jdInfo.bulletPoints ?? [],
          classification: c.jdInfo.classification ?? '',
          subclassification: c.jdInfo.subclassification ?? '',
          workArrangement: c.jdInfo.workArrangement ?? '',
          locationLabel: c.jdInfo.locationLabel ?? '',
          resolvedLocation: c.jdInfo.resolvedLocation ?? '',
          fitScore: c.jdInfo.fitScore ?? null,
          ofertaScore: c.jdInfo.ofertaScore ?? null,
          jdSummary: c.jdInfo.jdSummary ?? '',
          closed: Boolean(c.jdInfo.closed),
          licenceRisk: c.jdInfo.licenceRisk ?? null,
          source: c.jdInfo.source ?? '',
        }
      : undefined,
  }));

  const scoreJobs = [];
  for (let i = 0; i < 100; i += 1) {
    scoreJobs.push(baseCases[i % baseCases.length]);
  }
  const scorePayloadPath = join(workDir, 'score-payload-100.json');
  writeFileSync(scorePayloadPath, JSON.stringify({ todayIso: vectors.todayIso || TODAY_ISO, jobs: scoreJobs }));

  const datasets: Record<number, DatasetSpec> = {};
  for (const size of sizes) {
    const dbPath = join(workDir, `seed-${size}.db`);
    execFileSync('bun', [SEED_SCRIPT, '--count', String(size), '--seed', '42', '--today', TODAY_ISO, '--out', dbPath], {
      stdio: 'pipe',
    });
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare('SELECT id FROM jobs ORDER BY id LIMIT 100').all() as Array<{ id: string }>;
    db.close();
    const idsPath = join(workDir, `ids-${size}.json`);
    writeFileSync(idsPath, JSON.stringify(rows.map((r) => r.id)));
    datasets[size] = { dbPath, idsPath };
  }

  return { scorePayloadPath, datasets };
}

async function runColdStartSamples(
  target: BackendTarget,
  seedDbPath: string,
  dataDir: string,
  runs: number,
): Promise<{ coldStartMs: StatSummary; idleRssMiB: StatSummary }> {
  const coldStarts: number[] = [];
  const idleRss: number[] = [];

  for (let i = 0; i < runs; i += 1) {
    const copyDir = mkdtempSync(join(os.tmpdir(), `jw-cold-${target}-`));
    const dbCopy = join(copyDir, 'workbench.db');
    copyFileSync(seedDbPath, dbCopy);
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const spec = resolveLaunchSpec(target, port, dbCopy, dataDir, 'http://127.0.0.1:9/seek');
    const logs: string[] = [];
    const t0 = performance.now();
    const child = spawn(spec.cmd, spec.args, { cwd: spec.cwd, env: spec.env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout?.on('data', (d: Buffer) => logs.push(d.toString()));
    child.stderr?.on('data', (d: Buffer) => logs.push(d.toString()));

    try {
      const readyMs = await waitForReadyFast(baseUrl, child, logs, t0);
      const mem = readProcMemoryMiB(child.pid);
      coldStarts.push(readyMs);
      if (mem.rssMiB !== null) idleRss.push(mem.rssMiB);
    } finally {
      await stopProcess(child);
      rmSync(copyDir, { recursive: true, force: true });
    }
  }

  return {
    coldStartMs: summarizeNumbers(coldStarts),
    idleRssMiB: summarizeNumbers(idleRss),
  };
}

async function warmupBackend(baseUrl: string, scorePayloadJson: string): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    const res = await fetch(`${baseUrl}/api/jobs?sector=Tech&sort=rating&limit=50`);
    if (res.status !== 200) throw new Error(`Warmup GET /api/jobs failed with ${res.status}`);
    await res.arrayBuffer();
  }
  for (let i = 0; i < 5; i += 1) {
    const res = await fetch(`${baseUrl}/api/jobs/score`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: scorePayloadJson,
    });
    if (res.status !== 200) throw new Error(`Warmup POST /api/jobs/score failed with ${res.status}`);
    await res.arrayBuffer();
  }
}

async function runK6Scenario({
  scriptPath,
  vus,
  duration,
  envVars,
  summaryPath,
}: {
  scriptPath: string;
  vus: number;
  duration: string;
  envVars: Record<string, string>;
  summaryPath: string;
}): Promise<K6ScenarioResult> {
  const args = [
    'run',
    '--vus',
    String(vus),
    '--duration',
    duration,
    '--summary-trend-stats=avg,min,med,max,p(50),p(90),p(95),p(99)',
    '--summary-export',
    summaryPath,
  ];
  for (const [k, v] of Object.entries(envVars)) {
    args.push('-e', `${k}=${v}`);
  }
  args.push(scriptPath);

  try {
    await execFileAsync('k6', args, { cwd: REPO_ROOT, maxBuffer: 10 * 1024 * 1024 });
  } catch (err) {
    const e = err as { code?: number; stderr?: string; message?: string };
    // Exit code 99 means k6 thresholds crossed; summary export is still written.
    if (e.code !== 99 || !existsSync(summaryPath)) {
      throw new Error(`k6 failed for ${scriptPath} (code=${e.code}): ${e.stderr || e.message}`);
    }
  }

  const raw = JSON.parse(readFileSync(summaryPath, 'utf8')) as {
    metrics?: {
      http_reqs?: { count?: number; rate?: number };
      http_req_duration?: Record<string, number | undefined>;
      http_req_failed?: { value?: number };
    };
  };
  const reqs = raw.metrics?.http_reqs || {};
  const dur = raw.metrics?.http_req_duration || {};
  const failed = raw.metrics?.http_req_failed || {};

  return {
    vus,
    duration,
    requests: reqs.count ?? 0,
    rps: round(reqs.rate ?? 0, 2),
    errorRatePct: round((failed.value ?? 0) * 100, 3),
    avgMs: round(dur.avg, 3),
    p50Ms: round(dur['p(50)'] ?? dur.med, 3),
    p90Ms: round(dur['p(90)'], 3),
    p95Ms: round(dur['p(95)'], 3),
    p99Ms: round(dur['p(99)'], 3),
    maxMs: round(dur.max, 3),
  };
}

async function runLoadSuiteForSize(
  target: BackendTarget,
  size: number,
  dataset: DatasetSpec,
  scorePayloadPath: string,
  scorePayloadJson: string,
  dataDir: string,
  duration: string,
): Promise<SizeLoadResult> {
  const copyDir = mkdtempSync(join(os.tmpdir(), `jw-load-${target}-${size}-`));
  const dbCopy = join(copyDir, 'workbench.db');
  copyFileSync(dataset.dbPath, dbCopy);
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const spec = resolveLaunchSpec(target, port, dbCopy, dataDir, 'http://127.0.0.1:9/seek');
  const logs: string[] = [];
  const t0 = performance.now();
  const child = spawn(spec.cmd, spec.args, { cwd: spec.cwd, env: spec.env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout?.on('data', (d: Buffer) => logs.push(d.toString()));
  child.stderr?.on('data', (d: Buffer) => logs.push(d.toString()));

  try {
    await waitForReadyFast(baseUrl, child, logs, t0);
    const preLoadMem = readProcMemoryMiB(child.pid);
    await warmupBackend(baseUrl, scorePayloadJson);

    const jobsRead = await runK6Scenario({
      scriptPath: join(K6_DIR, 'jobs-read.ts'),
      vus: 10,
      duration,
      envVars: {
        BASE_URL: baseUrl,
        VUS: '10',
        DURATION: duration,
        QUERY: 'sector=Tech&sort=rating&limit=50',
      },
      summaryPath: join(RAW_RESULTS_DIR, `${target}-${size}-jobs-read.json`),
    });

    const scoreCpu = await runK6Scenario({
      scriptPath: join(K6_DIR, 'score-cpu.ts'),
      vus: 10,
      duration,
      envVars: {
        BASE_URL: baseUrl,
        VUS: '10',
        DURATION: duration,
        PAYLOAD_PATH: scorePayloadPath,
      },
      summaryPath: join(RAW_RESULTS_DIR, `${target}-${size}-score-cpu.json`),
    });

    const triageWrite = await runK6Scenario({
      scriptPath: join(K6_DIR, 'triage-write.ts'),
      vus: 4,
      duration,
      envVars: {
        BASE_URL: baseUrl,
        VUS: '4',
        DURATION: duration,
        IDS_PATH: dataset.idsPath,
      },
      summaryPath: join(RAW_RESULTS_DIR, `${target}-${size}-triage-write.json`),
    });

    const postLoadMem = readProcMemoryMiB(child.pid);
    return {
      datasetRows: size,
      memoryMiB: {
        preLoadRssMiB: preLoadMem.rssMiB,
        postLoadRssMiB: postLoadMem.rssMiB,
        peakRssMiB: postLoadMem.peakRssMiB,
      },
      scenarios: {
        jobsRead,
        scoreCpu,
        triageWrite,
      },
    };
  } finally {
    await stopProcess(child);
    rmSync(copyDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  mkdirSync(dirname(opts.outPath), { recursive: true });
  mkdirSync(RAW_RESULTS_DIR, { recursive: true });

  const workDir = mkdtempSync(join(os.tmpdir(), 'jw-bench-fixtures-'));
  const dataDir = join(workDir, 'data');
  prepareDataDir(dataDir);

  try {
    console.log('Capturing environment & artifact sizes...');
    const environment = captureEnvironment();
    const artifacts = measureArtifacts();

    console.log(`Seeding deterministic SQLite datasets (${opts.sizes.join(', ')})...`);
    const fixtureSizes = opts.sizes.includes(500) ? opts.sizes : [500, ...opts.sizes];
    const { scorePayloadPath, datasets } = buildFixtures(workDir, fixtureSizes);
    const scorePayloadJson = readFileSync(scorePayloadPath, 'utf8');

    const results: Record<string, unknown> = {};
    for (const target of opts.targets) {
      console.log(`\n=== Benchmarking backend: ${target} ===`);
      const cold = await runColdStartSamples(target, datasets[500].dbPath, dataDir, opts.coldRuns);
      console.log(
        `  Cold start median: ${cold.coldStartMs.median} ms | Idle RSS median: ${cold.idleRssMiB.median} MiB`,
      );

      const bySize: Record<string, SizeLoadResult> = {};
      for (const size of opts.sizes) {
        console.log(`  Running k6 suite (${size} rows, duration=${opts.k6Duration})...`);
        const loadResult = await runLoadSuiteForSize(
          target,
          size,
          datasets[size],
          scorePayloadPath,
          scorePayloadJson,
          dataDir,
          opts.k6Duration,
        );
        bySize[String(size)] = loadResult;
        console.log(
          `    [${size}] read=${loadResult.scenarios.jobsRead.rps} rps (p95 ${loadResult.scenarios.jobsRead.p95Ms}ms, err ${loadResult.scenarios.jobsRead.errorRatePct}%) | ` +
            `score=${loadResult.scenarios.scoreCpu.rps} rps (p95 ${loadResult.scenarios.scoreCpu.p95Ms}ms) | ` +
            `write=${loadResult.scenarios.triageWrite.rps} rps (p95 ${loadResult.scenarios.triageWrite.p95Ms}ms, err ${loadResult.scenarios.triageWrite.errorRatePct}%) | ` +
            `postRSS=${loadResult.memoryMiB.postLoadRssMiB} MiB`,
        );
      }

      results[target] = {
        target,
        artifact: artifacts[target],
        coldStartMs: cold.coldStartMs,
        idleRssMiB: cold.idleRssMiB,
        datasets: bySize,
      };
    }

    const summary = {
      schemaVersion: 1,
      config: {
        targets: opts.targets,
        sizes: opts.sizes,
        coldRuns: opts.coldRuns,
        k6Duration: opts.k6Duration,
        scenarios: {
          jobsRead: { method: 'GET', path: '/api/jobs?sector=Tech&sort=rating&limit=50', vus: 10 },
          scoreCpu: { method: 'POST', path: '/api/jobs/score', batchSize: 100, vus: 10 },
          triageWrite: { method: 'PATCH', path: '/api/jobs/{id}/triage', vus: 4 },
        },
      },
      environment,
      backends: results,
    };

    writeFileSync(opts.outPath, `${JSON.stringify(summary, null, 2)}\n`);
    console.log(`\nWrote backend benchmark summary: ${opts.outPath}`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
