#!/usr/bin/env bun
/**
 * Shared OpenAPI & scoring-parity contract test suite for all 7 job-workbench backends:
 *   - node-hono
 *   - bun-hono
 *   - spring-boot-jvm
 *   - spring-boot-native
 *   - quarkus-jvm
 *   - quarkus-native
 *   - rust-axum
 *
 * Usage:
 *   bun tests/contract/run-contract-suite.ts --target node-hono
 *   bun tests/contract/run-contract-suite.ts --all
 */

import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../..');
const VECTORS_PATH = join(REPO_ROOT, 'contracts/fixtures/scoring-vectors.json');
const PARITY_PROFILE_PATH = join(REPO_ROOT, 'contracts/fixtures/sydney-nw-profile.json');
const SEED_SCRIPT = join(REPO_ROOT, 'db/seed/generate_dataset.ts');
const TODAY_ISO = '2026-12-01';
const THREE_MIB = 3 * 1024 * 1024;

// Minimal valid 1x1 PNG binary (67 bytes) for real Typst image compilation tests
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489' +
    '0000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082',
  'hex',
);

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

interface CliOptions {
  targets: BackendTarget[];
  keepTmp: boolean;
}

interface LaunchSpec {
  cmd: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

interface MockUpstream {
  baseUrl: string;
  seekBaseUrl: string;
  jsonLdUrl: string;
  setScrapeDelay(ms: number): void;
  close(): Promise<void>;
}

interface GoldenScoreCase {
  id: string;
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
  expected: Record<string, unknown>;
}

interface GoldenVectorsFile {
  todayIso: string;
  scoreCases: GoldenScoreCase[];
}

function parseArgs(argv: string[]): CliOptions {
  const targets: string[] = [];
  let keepTmp = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target' && i + 1 < argv.length) {
      targets.push(argv[++i]);
    } else if (arg === '--all') {
      targets.push(...ALL_TARGETS);
    } else if (arg === '--keep-tmp') {
      keepTmp = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: bun tests/contract/run-contract-suite.ts --target <name> | --all [--keep-tmp]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (targets.length === 0) {
    throw new Error('Specify --target <name> or --all');
  }
  const typedTargets: BackendTarget[] = [];
  for (const t of targets) {
    if (!(ALL_TARGETS as readonly string[]).includes(t)) {
      throw new Error(`Unsupported target: ${t}. Allowed: ${ALL_TARGETS.join(', ')}`);
    }
    if (!typedTargets.includes(t as BackendTarget)) {
      typedTargets.push(t as BackendTarget);
    }
  }
  return { targets: typedTargets, keepTmp };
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

function findFirstMatch(dir: string, predicate: (name: string) => boolean): string | null {
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir)) {
    if (predicate(name)) return join(dir, name);
  }
  return null;
}

function resolveLaunchSpec(
  target: BackendTarget,
  port: number,
  dbPath: string,
  dataDir: string,
  seekBaseUrl: string,
  profileDir: string,
): LaunchSpec {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WORKBENCH_HOST: '127.0.0.1',
    WORKBENCH_PORT: String(port),
    WORKBENCH_DB_PATH: dbPath,
    WORKBENCH_DATA_DIR: dataDir,
    WORKBENCH_PROFILE_DIR: profileDir,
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
      if (!jar) throw new Error(`Spring Boot JVM jar not found in ${springTarget}`);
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
      if (!existsSync(runner)) throw new Error(`Quarkus JVM runner not found at ${runner}`);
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

async function startMockUpstream(): Promise<MockUpstream> {
  let scrapeDelayMs = 0;

  const seekSingleItem = {
    id: 97001122,
    title: 'Graduate Cloud Support Engineer',
    companyName: 'MockCloud Pty Ltd',
    locations: [{ label: 'Macquarie Park, NSW' }],
    workTypes: ['Full time'],
    listingDate: '2026-11-29T01:00:00Z',
    salaryLabel: '$78k - $88k + super',
    teaser: 'Great graduate entry role near Macquarie Park Metro supporting Linux and containers.',
    bulletPoints: ['TypeScript & Java backend debugging', 'Graduates encouraged to apply'],
    classifications: [
      {
        classification: { description: 'Information & Communication Technology' },
        subclassification: { description: 'Developers/Programmers' },
      },
    ],
    workArrangements: { displayText: 'Hybrid' },
  };

  const seekSearchItems = [
    seekSingleItem,
    {
      id: 97001123,
      title: 'Junior IT Service Desk Analyst',
      companyName: 'MockHills Health',
      locations: [{ label: 'Norwest, NSW' }],
      workTypes: ['Full time'],
      listingDate: '2026-11-30T02:00:00Z',
      salaryLabel: '$70k - $76k',
      teaser: 'Entry-level Level 1 support near Norwest Metro station.',
      bulletPoints: ['Active Directory and Linux support', 'Zero prior corporate experience needed'],
      classifications: [
        {
          classification: { description: 'Information & Communication Technology' },
          subclassification: { description: 'Help Desk & IT Support' },
        },
      ],
      workArrangements: { displayText: 'On-site' },
    },
  ];

  const jsonLdHtml = `<!doctype html>
<html>
<head>
  <title>Junior Backend Developer - Acme Corp</title>
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    "title": "Junior Backend Developer",
    "datePosted": "2026-11-28",
    "employmentType": "FULL_TIME",
    "hiringOrganization": { "@type": "Organization", "name": "Acme Corp" },
    "jobLocation": {
      "@type": "Place",
      "address": { "@type": "PostalAddress", "addressLocality": "Chatswood", "addressRegion": "NSW" }
    },
    "description": "<p>Build Java 25 and TypeScript services two minutes from Chatswood Metro.</p>"
  }
  </script>
</head>
<body><h1>Junior Backend Developer</h1></body>
</html>`;

  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname === '/seek/search') {
      const jobId = reqUrl.searchParams.get('jobId');
      const delay = jobId ? 0 : scrapeDelayMs;
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        if (jobId) {
          if (jobId === String(seekSingleItem.id)) {
            res.end(JSON.stringify({ data: [seekSingleItem], totalCount: 1 }));
          } else {
            res.end(JSON.stringify({ data: [], totalCount: 0 }));
          }
        } else {
          res.end(JSON.stringify({ data: seekSearchItems, totalCount: seekSearchItems.length }));
        }
      }, delay);
      return;
    }

    if (reqUrl.pathname === '/page/jsonld') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(jsonLdHtml);
      return;
    }

    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  });

  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    seekBaseUrl: `${baseUrl}/seek/search`,
    jsonLdUrl: `${baseUrl}/page/jsonld`,
    setScrapeDelay(ms: number) {
      scrapeDelayMs = ms;
    },
    close() {
      return new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    },
  };
}

async function waitForReady(
  baseUrl: string,
  child: ChildProcess,
  logs: string[],
): Promise<{ status: string; db: string; runtime: string }> {
  const deadline = Date.now() + 30_000;
  let lastErr = '';
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Process exited early with code ${child.exitCode}.\nLogs:\n${logs.join('')}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health/ready`);
      if (res.status === 200) {
        return (await res.json()) as { status: string; db: string; runtime: string };
      }
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for /health/ready (${lastErr}).\nLogs:\n${logs.join('')}`);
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

async function runTargetSuite(
  target: BackendTarget,
  vectors: GoldenVectorsFile,
  upstream: MockUpstream,
  keepTmp: boolean,
): Promise<void> {
  const workDir = mkdtempSync(join(tmpdir(), `jw-contract-${target}-`));
  const dbPath = join(workDir, 'workbench.db');
  const dataDir = join(workDir, 'data');
  const profileDir = join(workDir, 'profile');
  const resumesDir = join(dataDir, 'resumes');
  mkdirSync(resumesDir, { recursive: true });
  mkdirSync(profileDir, { recursive: true });
  mkdirSync(join(dataDir, 'evidence'), { recursive: true });
  mkdirSync(join(dataDir, 'output/workforce-australia'), { recursive: true });

  writeFileSync(join(profileDir, 'profile.json'), readFileSync(PARITY_PROFILE_PATH, 'utf8'));

  for (const rFile of [
    'Resume_Tech.pdf',
    'Resume_IT_Support.pdf',
    'Resume_Retail_Admin.pdf',
  ]) {
    writeFileSync(join(resumesDir, rFile), `%PDF-1.4\n% Dummy ${rFile}\n%%EOF\n`);
  }

  execFileSync('bun', [SEED_SCRIPT, '--count', '500', '--seed', '42', '--today', TODAY_ISO, '--profile', PARITY_PROFILE_PATH, '--out', dbPath], {
    stdio: 'pipe',
  });

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const spec = resolveLaunchSpec(target, port, dbPath, dataDir, upstream.seekBaseUrl, profileDir);
  const logs: string[] = [];
  const child = spawn(spec.cmd, spec.args, { cwd: spec.cwd, env: spec.env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout?.on('data', (d: Buffer) => logs.push(d.toString()));
  child.stderr?.on('data', (d: Buffer) => logs.push(d.toString()));

  let passed = false;
  try {
    // 1. Health live & ready
    const readyBody = await waitForReady(baseUrl, child, logs);
    assert.equal(readyBody.status, 'UP');
    assert.equal(readyBody.db, 'ok');
    assert.equal(readyBody.runtime, target);

    const liveRes = await fetch(`${baseUrl}/health/live`);
    assert.equal(liveRes.status, 200);
    assert.deepEqual(await liveRes.json(), { status: 'UP' });

    // 2. Scoring parity against all 20 scoreCases
    const scoreReq = {
      todayIso: vectors.todayIso,
      jobs: vectors.scoreCases.map((c) => ({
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
      })),
    };
    const scoreRes = await fetch(`${baseUrl}/api/jobs/score`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(scoreReq),
    });
    assert.equal(scoreRes.status, 200);
    const { scored } = (await scoreRes.json()) as { scored: Array<Record<string, unknown>> };
    assert.equal(scored.length, vectors.scoreCases.length);
    for (let i = 0; i < vectors.scoreCases.length; i += 1) {
      const tc = vectors.scoreCases[i];
      const got = scored[i];
      const exp = tc.expected;
      for (const field of [
        'sector',
        'resolvedLocation',
        'hills',
        'metroCbd',
        'locScore',
        'fitScore',
        'licenceRisk',
        'rating',
        'salary',
        'resumeTrack',
        'clMode',
        'timing',
        'urgent',
        'fresh',
        'note',
      ]) {
        assert.deepEqual(got[field], exp[field], `[${target}] scoreCase[${tc.id}].${field}`);
      }
    }

    // 3. GET /api/jobs filtering, sorting, counts
    const catRes = await fetch(`${baseUrl}/api/jobs?limit=25&offset=0`);
    assert.equal(catRes.status, 200);
    const cat = (await catRes.json()) as {
      counts: { total: number };
      jobs: Array<{ rating: number; sector: string; hills: boolean }>;
      resumes: unknown[];
      monthApplied: number;
    };
    assert.equal(cat.counts.total, 500);
    assert.equal(cat.jobs.length, 25);
    assert.equal(cat.resumes.length, 3);
    assert.ok(cat.monthApplied >= 1, 'Expected monthApplied >= 1');
    assert.ok(cat.jobs[0].rating >= cat.jobs[1].rating, 'Expected rating descending default sort');

    const hillsRes = await fetch(`${baseUrl}/api/jobs?sector=Tech&hills=true&sort=loc&limit=10`);
    assert.equal(hillsRes.status, 200);
    const hillsCat = (await hillsRes.json()) as {
      counts: { total: number };
      jobs: Array<{ sector: string; hills: boolean }>;
    };
    assert.equal(hillsCat.counts.total, 500, 'counts.total must stay unfiltered');
    assert.ok(hillsCat.jobs.every((j) => j.sector === 'Tech' && j.hills === true));

    // 4. POST /api/jobs/lookup (SEEK, JSON-LD, invalid URL -> 400)
    const seekLookup = await fetch(`${baseUrl}/api/jobs/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://au.seek.com/job/97001122?token=abc' }),
    });
    assert.equal(seekLookup.status, 200);
    const seekMeta = (await seekLookup.json()) as Record<string, unknown>;
    assert.equal(seekMeta.fetched, true);
    assert.equal(seekMeta.portal, 'SEEK');
    assert.equal(seekMeta.externalId, '97001122');
    assert.equal(seekMeta.company, 'MockCloud Pty Ltd');
    assert.equal(seekMeta.location, 'Macquarie Park, NSW');

    const jsonLdLookup = await fetch(`${baseUrl}/api/jobs/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: upstream.jsonLdUrl }),
    });
    assert.equal(jsonLdLookup.status, 200);
    const ldMeta = (await jsonLdLookup.json()) as Record<string, unknown>;
    assert.equal(ldMeta.fetched, true);
    assert.equal(ldMeta.source, 'json-ld');
    assert.equal(ldMeta.company, 'Acme Corp');
    assert.equal(ldMeta.role, 'Junior Backend Developer');

    const badLookup = await fetch(`${baseUrl}/api/jobs/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'ftp://invalid.example.com/job' }),
    });
    assert.equal(badLookup.status, 400);
    const badLookupErr = (await badLookup.json()) as { code: string };
    assert.equal(badLookupErr.code, 'INVALID_URL');

    // 5. POST /api/jobs/add + duplicate 409
    const addPayload = {
      url: 'https://careers.example.com/roles/new-grad-sre?ref=contract',
      company: 'Contract Test Co',
      role: 'Graduate SRE',
      location: 'Bella Vista, NSW',
      workType: 'Full time',
      postedDate: '2026-11-30',
      intel: {
        salaryLabel: '$85k + super',
        teaser: 'Entry SRE working with Linux, Docker and Kubernetes.',
        workArrangement: 'Hybrid',
      },
    };
    const addRes = await fetch(`${baseUrl}/api/jobs/add`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(addPayload),
    });
    assert.equal(addRes.status, 201);
    const addedJob = (await addRes.json()) as { id: string; company: string; locScore: number; hills: boolean };
    assert.equal(addedJob.company, 'Contract Test Co');
    assert.equal(addedJob.locScore, 5);
    assert.equal(addedJob.hills, true);

    const dupRes = await fetch(`${baseUrl}/api/jobs/add`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(addPayload),
    });
    assert.equal(dupRes.status, 409);
    const dupErr = (await dupRes.json()) as { code: string; existingJobId: string };
    assert.equal(dupErr.code, 'DUPLICATE_JOB');
    assert.equal(dupErr.existingJobId, addedJob.id);

    // 6. POST /api/jobs/scrape + concurrent 409 SCRAPE_IN_PROGRESS + second dedup run
    upstream.setScrapeDelay(600);
    const scrapeP1 = fetch(`${baseUrl}/api/jobs/scrape`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sinceDays: 7, dryRun: false, company: 'SEEK' }),
    });
    await new Promise((r) => setTimeout(r, 100));
    const scrapeP2 = fetch(`${baseUrl}/api/jobs/scrape`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sinceDays: 7, dryRun: false, company: 'SEEK' }),
    });
    const [s1, s2] = await Promise.all([scrapeP1, scrapeP2]);
    upstream.setScrapeDelay(0);
    assert.equal(s1.status, 200);
    assert.equal(s2.status, 409);
    const s1Body = (await s1.json()) as { status: string; fetchedCount: number; addedCount: number };
    const s2Body = (await s2.json()) as { code: string };
    assert.equal(s1Body.status, 'succeeded');
    assert.equal(s1Body.fetchedCount, 2);
    assert.equal(s1Body.addedCount, 2);
    assert.equal(s2Body.code, 'SCRAPE_IN_PROGRESS');

    const scrapeRepeat = await fetch(`${baseUrl}/api/jobs/scrape`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sinceDays: 7, dryRun: false }),
    });
    assert.equal(scrapeRepeat.status, 200);
    const repeatBody = (await scrapeRepeat.json()) as {
      fetchedCount: number;
      addedCount: number;
      duplicateCount: number;
    };
    assert.equal(repeatBody.fetchedCount, 2);
    assert.equal(repeatBody.addedCount, 0);
    assert.equal(repeatBody.duplicateCount, 2);

    // 7. PATCH /api/jobs/{id}/triage, GET /api/state, POST /api/state, PUT /api/jobs/{id}/intel
    const patchTriage = await fetch(`${baseUrl}/api/jobs/${addedJob.id}/triage`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ triageStatus: 'Saved' }),
    });
    assert.equal(patchTriage.status, 200);
    const triageUpdated = (await patchTriage.json()) as { id: string; triageStatus: string };
    assert.equal(triageUpdated.id, addedJob.id);
    assert.equal(triageUpdated.triageStatus, 'Saved');

    const stateAfterPatch = (await (await fetch(`${baseUrl}/api/state`)).json()) as Record<string, string>;
    assert.equal(stateAfterPatch[addedJob.id], 'Saved');

    const statePostSingle = await fetch(`${baseUrl}/api/state`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: addedJob.id, status: 'Skip' }),
    });
    assert.equal(statePostSingle.status, 200);
    assert.equal(((await statePostSingle.json()) as { updated: number }).updated, 1);

    const statePostBatch = await fetch(`${baseUrl}/api/state`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ statuses: { [addedJob.id]: 'Saved' } }),
    });
    assert.equal(statePostBatch.status, 200);
    assert.equal(((await statePostBatch.json()) as { updated: number }).updated, 1);

    const intelPut = await fetch(`${baseUrl}/api/jobs/${addedJob.id}/intel`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fitScoreOvr: 4.9,
        resolvedLocOvr: 'Castle Hill, NSW',
        jdSummary: 'Custom intel rescore test.',
        closed: false,
        source: 'manual-test',
      }),
    });
    assert.equal(intelPut.status, 200);
    const rescored = (await intelPut.json()) as { fitScore: number; locScore: number; rating: number };
    assert.equal(rescored.fitScore, 4.9);
    assert.equal(rescored.locScore, 5);
    assert.equal(rescored.rating, 4.9);

    // 8. POST /api/apply (valid PNG + 413 oversized) + evidence upload/download
    const applyForm = new FormData();
    applyForm.set('jobId', addedJob.id);
    applyForm.set('company', 'Contract Test Co');
    applyForm.set('role', 'Graduate SRE');
    applyForm.set('via', 'careers.example.com');
    applyForm.set('appliedDate', TODAY_ISO);
    applyForm.set('url', 'https://careers.example.com/roles/new-grad-sre');
    applyForm.set('notes', 'Ref: REQ-9901 - Submitted via portal');
    applyForm.append('evidence', new Blob([TINY_PNG], { type: 'image/png' }), 'confirmation screenshot.png');

    const applyRes = await fetch(`${baseUrl}/api/apply`, { method: 'POST', body: applyForm });
    assert.equal(applyRes.status, 201);
    const appRec = (await applyRes.json()) as {
      id: number;
      jobId: string;
      evidence: Array<{ sizeBytes: number; sha256: string; href: string }>;
    };
    assert.equal(appRec.jobId, addedJob.id);
    assert.equal(appRec.evidence.length, 1);
    const ev1 = appRec.evidence[0];
    assert.equal(ev1.sizeBytes, TINY_PNG.length);
    assert.equal(ev1.sha256, createHash('sha256').update(TINY_PNG).digest('hex'));

    const evDownload = await fetch(`${baseUrl}${ev1.href}`);
    assert.equal(evDownload.status, 200);
    const evBuf = Buffer.from(await evDownload.arrayBuffer());
    assert.deepEqual(evBuf, TINY_PNG);

    const evForm = new FormData();
    evForm.append('files', new Blob([Buffer.from('%PDF-1.4\n% Receipt\n%%EOF\n')], { type: 'application/pdf' }), 'receipt.pdf');
    const evUpload = await fetch(`${baseUrl}/api/applications/${appRec.id}/evidence`, { method: 'POST', body: evForm });
    assert.equal(evUpload.status, 201);
    const evUploadBody = (await evUpload.json()) as { files: Array<{ filename: string }> };
    assert.equal(evUploadBody.files.length, 1);
    assert.ok(evUploadBody.files[0].filename.startsWith('02-'));

    const tooBigForm = new FormData();
    tooBigForm.append('files', new Blob([Buffer.alloc(THREE_MIB + 64, 65)], { type: 'application/pdf' }), 'huge.pdf');
    const tooBigRes = await fetch(`${baseUrl}/api/applications/${appRec.id}/evidence`, { method: 'POST', body: tooBigForm });
    assert.equal(tooBigRes.status, 413);

    const badExtRes = await fetch(`${baseUrl}/api/applications/${appRec.id}/evidence/evil.sh`);
    assert.equal(badExtRes.status, 400);

    // 9. GET /api/effort, POST /api/effort-pdf, GET /api/effort-pdf/{filename}
    const effortRes = await fetch(`${baseUrl}/api/effort?from=2026-12-01&to=2026-12-31`);
    assert.equal(effortRes.status, 200);
    const effort = (await effortRes.json()) as {
      from: string;
      to: string;
      rows: Array<{ num: number; dateBasis: string; evidence: { state: string } }>;
    };
    assert.equal(effort.from, '2026-12-01');
    assert.equal(effort.to, '2026-12-31');
    const createdRow = effort.rows.find((r) => r.num === appRec.id);
    assert.ok(createdRow, 'Newly logged application must appear in /api/effort');
    assert.equal(createdRow.dateBasis, 'status-log');
    assert.equal(createdRow.evidence.state, 'present');

    const pdfCompileRes = await fetch(`${baseUrl}/api/effort-pdf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ from: '2026-12-01', to: '2026-12-31', listOnly: false }),
    });
    assert.equal(pdfCompileRes.status, 200);
    const pdfMeta = (await pdfCompileRes.json()) as {
      filename: string;
      sizeBytes: number;
      underLimit: boolean;
      downloadUrl: string;
    };
    assert.ok(pdfMeta.filename.startsWith('job-search-effort-'));
    assert.ok(pdfMeta.sizeBytes > 100 && pdfMeta.sizeBytes < THREE_MIB);
    assert.equal(pdfMeta.underLimit, true);

    const pdfDownload = await fetch(`${baseUrl}${pdfMeta.downloadUrl}`);
    assert.equal(pdfDownload.status, 200);
    assert.ok((pdfDownload.headers.get('content-type') || '').includes('application/pdf'));
    const pdfBytes = Buffer.from(await pdfDownload.arrayBuffer());
    assert.equal(pdfBytes.subarray(0, 5).toString('utf8'), '%PDF-');

    // 10. Resumes, Profile & Settings, & Exports
    const resOk = await fetch(`${baseUrl}/api/resumes/Resume_Tech.pdf`);
    assert.equal(resOk.status, 200);
    const res404 = await fetch(`${baseUrl}/api/resumes/secret.pdf`);
    assert.equal(res404.status, 404);

    const profRes = await fetch(`${baseUrl}/api/profile`);
    assert.equal(profRes.status, 200);
    const profBody = (await profRes.json()) as {
      profileId: string;
      locationLabels: { homeLabel: string };
    };
    assert.equal(profBody.profileId, 'sydney-nw-fixture');
    assert.equal(profBody.locationLabels.homeLabel, 'Hills');

    const putSetRes = await fetch(`${baseUrl}/api/profile/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        candidateName: 'Jordan Override',
        homeLabel: 'NW Metro',
        metroLabel: 'City Direct',
      }),
    });
    assert.equal(putSetRes.status, 200);
    const updatedProf = (await putSetRes.json()) as {
      candidate: { fullName: string };
      locationLabels: { homeLabel: string };
    };
    assert.equal(updatedProf.candidate.fullName, 'Jordan Override');
    assert.equal(updatedProf.locationLabels.homeLabel, 'NW Metro');

    const refetchProf = (await (await fetch(`${baseUrl}/api/profile`)).json()) as {
      candidate: { fullName: string };
      locationLabels: { homeLabel: string };
    };
    assert.equal(refetchProf.candidate.fullName, 'Jordan Override');
    assert.equal(refetchProf.locationLabels.homeLabel, 'NW Metro');

    const mdRes = await fetch(`${baseUrl}/api/export/tracker.md`);
    assert.equal(mdRes.status, 200);
    const mdText = await mdRes.text();
    assert.ok(mdText.includes('| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |'));
    assert.ok(mdText.includes('Contract Test Co'));

    const csvRes = await fetch(`${baseUrl}/api/export/jobs.csv`);
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.startsWith('id,sector,company,role,'));
    assert.ok(csvText.includes('Contract Test Co'));

    passed = true;
    console.log(`PASS ${target}: all 19 OpenAPI endpoints & 20 scoreCases parity verified`);
  } catch (err) {
    const errDetail = err instanceof Error ? (err.stack || err.message) : String(err);
    console.error(`FAIL ${target}: ${errDetail}`);
    if (logs.length > 0) {
      console.error(`--- ${target} process output (tail) ---\n${logs.join('').slice(-3000)}`);
    }
    throw err;
  } finally {
    await stopProcess(child);
    if (!keepTmp && passed) {
      rmSync(workDir, { recursive: true, force: true });
    } else if (!passed) {
      console.error(`Preserved failing workspace at ${workDir}`);
    }
  }
}

async function main(): Promise<void> {
  const { targets, keepTmp } = parseArgs(process.argv.slice(2));
  const vectors = JSON.parse(readFileSync(VECTORS_PATH, 'utf8')) as GoldenVectorsFile;
  const upstream = await startMockUpstream();

  let failures = 0;
  try {
    for (const target of targets) {
      try {
        await runTargetSuite(target, vectors, upstream, keepTmp);
      } catch {
        failures += 1;
      }
    }
  } finally {
    await upstream.close();
  }

  if (failures > 0) {
    console.error(`\nContract suite FAILED (${failures}/${targets.length} targets failed)`);
    process.exit(1);
  }
  console.log(`\nContract suite PASSED (${targets.length}/${targets.length} targets passed)`);
}

void main();
