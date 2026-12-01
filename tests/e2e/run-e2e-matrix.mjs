#!/usr/bin/env node
/**
 * Cross-stack Playwright E2E parity runner across all 3 frontends and selected backend targets.
 *
 * Usage:
 *   node tests/e2e/run-e2e-matrix.mjs
 *   node tests/e2e/run-e2e-matrix.mjs --frontends react,solid,angular --backends node-hono,spring-boot-jvm,quarkus-jvm
 *   node tests/e2e/run-e2e-matrix.mjs --all-backends
 */

import { execFileSync, spawn } from 'node:child_process';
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
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../..');
const SEED_SCRIPT = join(REPO_ROOT, 'db/seed/generate_dataset.mjs');
const TODAY_ISO = '2026-12-01';

const ALL_FRONTENDS = ['react', 'solid', 'angular'];
const DEFAULT_BACKENDS = ['node-hono', 'spring-boot-jvm', 'quarkus-jvm'];
const ALL_BACKENDS = [
  'node-hono',
  'bun-hono',
  'spring-boot-jvm',
  'spring-boot-native',
  'quarkus-jvm',
  'quarkus-native',
  'rust-axum',
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function parseArgs(argv) {
  let frontends = [...ALL_FRONTENDS];
  let backends = [...DEFAULT_BACKENDS];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--frontends' && i + 1 < argv.length) {
      frontends = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (arg === '--backends' && i + 1 < argv.length) {
      backends = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (arg === '--all-backends') {
      backends = [...ALL_BACKENDS];
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node tests/e2e/run-e2e-matrix.mjs [--frontends react,solid,angular] [--backends ...] [--all-backends]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  for (const f of frontends) {
    if (!ALL_FRONTENDS.includes(f)) throw new Error(`Unsupported frontend: ${f}`);
  }
  for (const b of backends) {
    if (!ALL_BACKENDS.includes(b)) throw new Error(`Unsupported backend: ${b}`);
  }
  return { frontends, backends };
}

function resolveFrontendDist(name) {
  if (name === 'react') return join(REPO_ROOT, 'frontends/react-app/dist');
  if (name === 'solid') return join(REPO_ROOT, 'frontends/solid-app/dist');
  if (name === 'angular') return join(REPO_ROOT, 'frontends/angular-app/dist/browser');
  throw new Error(`Unknown frontend: ${name}`);
}

async function getFreePort() {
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

function findFirstMatch(dir, predicate) {
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir)) {
    if (predicate(name)) return join(dir, name);
  }
  return null;
}

function resolveBackendSpec(target, port, dbPath, dataDir, seekBaseUrl) {
  const env = {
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
      return { cmd: 'node', args: ['--experimental-strip-types', join(tsDir, 'src/node-server.ts')], cwd: REPO_ROOT, env };
    case 'bun-hono':
      return { cmd: 'bun', args: ['run', join(tsDir, 'src/bun-server.ts')], cwd: REPO_ROOT, env };
    case 'spring-boot-jvm': {
      const jar = findFirstMatch(springTarget, (n) => n.endsWith('.jar') && !n.endsWith('.jar.original') && !n.includes('sources'));
      if (!jar) throw new Error(`Spring Boot jar not found in ${springTarget}`);
      return { cmd: 'java', args: ['--enable-native-access=ALL-UNNAMED', '-Xmx256m', '-jar', jar], cwd: REPO_ROOT, env };
    }
    case 'spring-boot-native': {
      const bin = findFirstMatch(springTarget, (n) => (n === 'spring-boot-app' || n === 'job-workbench-spring') && !n.includes('.'));
      if (!bin) throw new Error(`Spring Boot native executable not found in ${springTarget}`);
      return { cmd: bin, args: [], cwd: REPO_ROOT, env };
    }
    case 'quarkus-jvm': {
      const runner = join(quarkusTarget, 'quarkus-app/quarkus-run.jar');
      if (!existsSync(runner)) throw new Error(`Quarkus runner not found at ${runner}`);
      return { cmd: 'java', args: ['--enable-native-access=ALL-UNNAMED', '-Xmx256m', '-jar', runner], cwd: REPO_ROOT, env };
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
    default:
      throw new Error(`Unknown backend: ${target}`);
  }
}

async function startMockSeekUpstream() {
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

  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname === '/seek/search') {
      const jobId = reqUrl.searchParams.get('jobId');
      res.writeHead(200, { 'content-type': 'application/json' });
      if (jobId === String(seekSingleItem.id)) {
        res.end(JSON.stringify({ data: [seekSingleItem], totalCount: 1 }));
      } else {
        res.end(JSON.stringify({ data: [seekSingleItem], totalCount: 1 }));
      }
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return {
    seekBaseUrl: `http://127.0.0.1:${port}/seek/search`,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

async function startStaticServer(rootDir) {
  if (!existsSync(join(rootDir, 'index.html'))) {
    throw new Error(`Frontend dist missing index.html at ${rootDir}. Run npm run build:frontends first.`);
  }
  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const rel = reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '');
    const candidate = resolve(rootDir, rel);
    const safePath = candidate.startsWith(rootDir) && existsSync(candidate) && statSync(candidate).isFile()
      ? candidate
      : join(rootDir, 'index.html');
    const ext = extname(safePath);
    res.writeHead(200, { 'content-type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(readFileSync(safePath));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

async function waitForReady(baseUrl, child, logs) {
  const deadline = Date.now() + 30_000;
  let lastErr = '';
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Backend exited with ${child.exitCode}.\n${logs.join('')}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health/ready`);
      if (res.status === 200) return await res.json();
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err.message;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/health/ready (${lastErr}).\n${logs.join('')}`);
}

async function stopProcess(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  const exited = await Promise.race([
    new Promise((r) => child.once('exit', () => r(true))),
    new Promise((r) => setTimeout(() => r(false), 5000)),
  ]);
  if (!exited && child.exitCode === null) {
    child.kill('SIGKILL');
    await new Promise((r) => child.once('exit', r));
  }
}

async function runCell(frontend, backend, upstream) {
  const workDir = mkdtempSync(join(tmpdir(), `jw-e2e-${frontend}-${backend}-`));
  const dbPath = join(workDir, 'workbench.db');
  const dataDir = join(workDir, 'data');
  const resumesDir = join(dataDir, 'resumes');
  mkdirSync(resumesDir, { recursive: true });
  mkdirSync(join(dataDir, 'evidence'), { recursive: true });
  mkdirSync(join(dataDir, 'output/workforce-australia'), { recursive: true });

  for (const rFile of [
    'Resume_Tech.pdf',
    'Resume_IT_Support.pdf',
    'Resume_Retail_Admin.pdf',
  ]) {
    writeFileSync(join(resumesDir, rFile), `%PDF-1.4\n% Dummy ${rFile}\n%%EOF\n`);
  }

  execFileSync('node', [SEED_SCRIPT, '--count', '500', '--seed', '42', '--today', TODAY_ISO, '--out', dbPath], {
    stdio: 'pipe',
  });

  const bePort = await getFreePort();
  const beUrl = `http://127.0.0.1:${bePort}`;
  const spec = resolveBackendSpec(backend, bePort, dbPath, dataDir, upstream.seekBaseUrl);
  const logs = [];
  const backendProc = spawn(spec.cmd, spec.args, { cwd: spec.cwd, env: spec.env, stdio: ['ignore', 'pipe', 'pipe'] });
  backendProc.stdout.on('data', (d) => logs.push(d.toString()));
  backendProc.stderr.on('data', (d) => logs.push(d.toString()));

  const feServer = await startStaticServer(resolveFrontendDist(frontend));
  const playwrightCli = join(REPO_ROOT, 'node_modules/@playwright/test/cli.js');

  try {
    await waitForReady(beUrl, backendProc, logs);
    const e2eUrl = `${feServer.url}/?api=${encodeURIComponent(beUrl)}`;
    console.log(`\n=== E2E Cell: ${frontend} × ${backend} ===`);
    console.log(`Frontend: ${e2eUrl}`);

    await new Promise((resolveRun, rejectRun) => {
      const pw = spawn('node', [playwrightCli, 'test', '--config', join(__dirname, 'playwright.config.mjs')], {
        cwd: __dirname,
        env: {
          ...process.env,
          E2E_FRONTEND_URL: e2eUrl,
          E2E_RUNTIME: backend,
        },
        stdio: 'inherit',
      });
      pw.on('exit', (code) => {
        if (code === 0) resolveRun();
        else rejectRun(new Error(`Playwright exited with code ${code} for ${frontend} x ${backend}`));
      });
    });

    return { frontend, backend, ok: true };
  } catch (err) {
    console.error(`--- Backend logs for ${frontend} x ${backend} ---\n${logs.join('').slice(-4000)}\n--- end backend logs ---`);
    throw err;
  } finally {
    await stopProcess(backendProc);
    await feServer.close();
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function main() {
  const { frontends, backends } = parseArgs(process.argv.slice(2));
  const upstream = await startMockSeekUpstream();
  const results = [];

  try {
    for (const frontend of frontends) {
      for (const backend of backends) {
        try {
          const res = await runCell(frontend, backend, upstream);
          results.push(res);
        } catch (err) {
          console.error(`FAIL [${frontend} x ${backend}]: ${err.message}`);
          results.push({ frontend, backend, ok: false, error: err.message });
        }
      }
    }
  } finally {
    await upstream.close();
  }

  console.log('\n=== Cross-Stack E2E Matrix Summary ===');
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.frontend.padEnd(8)} x ${r.backend}`);
  }
  const passed = results.filter((r) => r.ok).length;
  console.log(`Total: ${passed}/${results.length} cells passed.`);
  if (passed !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
