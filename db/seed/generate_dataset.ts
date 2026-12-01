#!/usr/bin/env bun
/**
 * Deterministic SQLite benchmark dataset generator for job-workbench.
 * Uses built-in `node:sqlite` (zero external dependencies) and shares
 * `db/migrations/V*.sql` across all 7 backend targets.
 *
 * Usage:
 *   bun db/seed/generate_dataset.ts --count <500|1000|2000> --out <path.db> [--seed 42] [--today 2026-12-01] [--profile <profile.json>]
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../..');
const MIGRATIONS_DIR = join(REPO_ROOT, 'db/migrations');

interface CliOptions {
  count: number;
  seed: number;
  today: string;
  outPath: string;
  profilePath: string;
}

function parseArgs(argv: string[]): CliOptions {
  const out: CliOptions = { count: 500, seed: 42, today: '2026-12-01', outPath: '', profilePath: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--count' && i + 1 < argv.length) out.count = Number(argv[++i]);
    else if (a === '--out' && i + 1 < argv.length) out.outPath = argv[++i];
    else if (a === '--seed' && i + 1 < argv.length) out.seed = Number(argv[++i]);
    else if (a === '--today' && i + 1 < argv.length) out.today = String(argv[++i]);
    else if (a === '--profile' && i + 1 < argv.length) out.profilePath = String(argv[++i]);
    else if (a === '--help' || a === '-h') {
      console.log('Usage: bun db/seed/generate_dataset.ts --count <N> --out <path.db> [--seed 42] [--today 2026-12-01] [--profile <profile.json>]');
      process.exit(0);
    } else {
      throw new Error(`Unknown or incomplete argument: ${a}`);
    }
  }
  if (!out.outPath) throw new Error('--out <path.db> is required');
  if (!Number.isInteger(out.count) || out.count < 1) throw new Error(`Invalid --count: ${out.count}`);
  if (!Number.isFinite(out.seed)) throw new Error(`Invalid --seed: ${out.seed}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(out.today)) throw new Error(`Invalid --today: ${out.today}`);
  return out;
}

/** Deterministic Mulberry32 PRNG */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length)];
}

function addDays(isoDate: string, deltaDays: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`) + deltaDays * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

const COMPANIES: readonly string[] = [
  'Northstar Systems', 'Atlassian', 'Canva', 'Acme Cloud', 'Pacific Bank',
  'SafetyCulture', 'WiseTech Global', 'Telstra Purple', 'Optus', 'JB Hi-Fi',
  'Metro Municipal Council', 'Regional City Council', 'Kmart Retail', 'Hardware Supply Co',
  'Civic Transit Ops', 'Digital Services Dept', 'Datacom', 'Summit Tech', 'Kinetic IT',
  'Shield Credit Union', 'Capricorn Society', 'Harbor Health', 'REA Group', 'Xero',
  'Metro Grocers', 'Coastal Retail', 'Harvey Norman', 'Officeworks', 'QBE Group',
  'Suncorp Group', 'Cochlear', 'ResMed', 'Broadband Net', 'MYOB',
];

const TECH_ROLES: readonly string[] = [
  'Graduate Software Engineer', 'Junior Java Developer', 'IT Support Officer',
  'Service Desk Analyst', 'Desktop Support Technician', 'Junior DevOps Engineer',
  'Junior Linux Systems Administrator', 'Application Support Analyst',
  'QA Test Analyst', 'Graduate Site Reliability Engineer',
  'Level 1 Support Analyst', 'Junior Full Stack Developer',
];

const ADMIN_ROLES: readonly string[] = [
  'Administration Officer', 'Junior Office Coordinator', 'Data Entry Assistant',
  'Receptionist & Client Support', 'Project Coordinator', 'Workplace Coordinator',
  'Client Support Representative', 'Business Support Officer',
];

const RETAIL_ROLES: readonly string[] = [
  'Retail Sales Assistant', 'Sales Associate', 'Electronics Team Member',
  'Customer Service Representative', 'Retail Consultant', 'Store Seasonal Team Member',
];

const GENERIC_LOCAL_LOCATIONS: readonly string[] = [
  'Northside, Metro City', 'Tech Park, Metro City', 'Innovation Hub, Metro City',
  'Greenway, Metro City', 'Hillview, Metro City', 'Ridgecrest, Metro City',
];

const GENERIC_TRANSIT_LOCATIONS: readonly string[] = [
  'Central District, Metro City', 'Downtown, Metro City', 'Harborfront, Metro City',
  'Civic Center, Metro City', 'Westgate, Metro City', 'Midtown, Metro City',
  'Riverside, Metro City', 'Metro City', 'Oakwood, Metro City',
];

const GENERIC_OUTER_LOCATIONS: readonly string[] = [
  'Southbay, Metro City', 'Eastside, Metro City', 'Airport Industrial, Metro City',
  'Outer Logistics Park, Metro City', 'Far West Depot, Metro City',
];

const SYDNEY_LOCAL_LOCATIONS: readonly string[] = [
  'Kellyville, NSW', 'Castle Hill, NSW', 'Norwest, NSW',
  'Bella Vista, NSW', 'Macquarie Park, NSW', 'Chatswood, NSW', 'Epping, NSW',
];

const SYDNEY_TRANSIT_LOCATIONS: readonly string[] = [
  'Sydney CBD, NSW', 'North Sydney, NSW', 'Parramatta, NSW',
  'Surry Hills, NSW', 'Barangaroo, NSW', 'St Leonards, NSW',
  'Rhodes, NSW', 'Sydney NSW', 'Blacktown, NSW', 'Pyrmont, NSW',
];

const SYDNEY_OUTER_LOCATIONS: readonly string[] = [
  'Penrith, NSW', 'Eastern Creek, NSW', 'Liverpool, NSW',
  'Wetherill park, NSW', 'Dural, NSW', 'Brookvale, NSW',
];

const TECH_TEASERS: readonly string[] = [
  'Structured graduate engineering rotation across backend APIs, Linux and SQL.',
  'Level 1 IT support across Windows, macOS, Linux desktops and cloud identity.',
  'Entry-level software and DevOps role - graduates encouraged to apply.',
  'Work with Java 25, TypeScript, Postgres, Docker and Kubernetes in an Agile squad.',
  'Fast-paced service desk near transit station supporting 400+ internal staff.',
  'Multi-site client travel across regional schools (requires valid licence occasionally).',
  'Requires 5+ years commercial experience with SAP S/4HANA and enterprise migrations.',
];

const SALARIES: readonly string[] = [
  '', '', '', '$70k - $85k + super', '$75,000 - $90,000', '$65k - $75k',
  '$85k - $105k pkg', '$120k - $140k + super', '$32 - $36 per hour', '$600 p.d.',
];

const { count, seed, today, outPath, profilePath } = parseArgs(process.argv.slice(2));
let useSydneyLocations = false;
let companySuffix = ' Group';
if (profilePath) {
  const absProf = resolve(process.cwd(), profilePath);
  if (existsSync(absProf)) {
    const prof = JSON.parse(readFileSync(absProf, 'utf8')) as { location?: { defaultLocation?: string } };
    if (String(prof?.location?.defaultLocation || '').includes('Sydney')) {
      useSydneyLocations = true;
      companySuffix = ' NSW';
    }
  }
}
const LOCAL_LOCATIONS = useSydneyLocations ? SYDNEY_LOCAL_LOCATIONS : GENERIC_LOCAL_LOCATIONS;
const TRANSIT_LOCATIONS = useSydneyLocations ? SYDNEY_TRANSIT_LOCATIONS : GENERIC_TRANSIT_LOCATIONS;
const OUTER_LOCATIONS = useSydneyLocations ? SYDNEY_OUTER_LOCATIONS : GENERIC_OUTER_LOCATIONS;

const absOut = resolve(process.cwd(), outPath);
mkdirSync(dirname(absOut), { recursive: true });
for (const suffix of ['', '-wal', '-shm']) {
  if (existsSync(absOut + suffix)) rmSync(absOut + suffix, { force: true });
}

const rng = mulberry32(seed);
const db = new DatabaseSync(absOut);
const migrationFiles = readdirSync(MIGRATIONS_DIR).filter((f) => /^V\d+__.*\.sql$/i.test(f)).sort();
for (const mf of migrationFiles) {
  db.exec(readFileSync(join(MIGRATIONS_DIR, mf), 'utf8'));
}
db.exec('PRAGMA foreign_keys = ON;');

const insertJob = db.prepare(`
  INSERT INTO jobs (
    id, portal, external_id, canonical_url, company, role,
    location_raw, work_type, posted_date, closes_date, raw_meta,
    triage_status, pipeline_stage, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const insertLink = db.prepare(`
  INSERT INTO job_links (job_id, portal, label, url, created_at)
  VALUES (?, ?, ?, ?, ?)
`);

const insertIntel = db.prepare(`
  INSERT INTO job_intel (
    job_id, salary_label, teaser, bullet_points_json, classification,
    subclassification, work_arrangement, location_label, resolved_loc_ovr,
    fit_score_ovr, oferta_score, jd_summary, closed, licence_risk_ovr,
    source, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const insertApp = db.prepare(`
  INSERT INTO applications (
    job_id, applied_date, company, role, score_label, status,
    via, url, notes, pdf_status, report_ref, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const insertStatusEvent = db.prepare(`
  INSERT INTO status_events (
    application_id, event_date, from_status, to_status, source, note, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
`);

const insertEvidence = db.prepare(`
  INSERT INTO evidence_files (
    application_id, filename, storage_rel_path, mime_type, size_bytes, sha256, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
`);

const nowIso = `${today}T09:00:00Z`;
let appCounter = 0;

db.exec('BEGIN;');
try {
  for (let i = 0; i < count; i += 1) {
    const sectorRoll = rng();
    const sector = sectorRoll < 0.58 ? 'Tech' : sectorRoll < 0.84 ? 'Office Admin' : 'Retail';
    const role = sector === 'Tech'
      ? pick(rng, TECH_ROLES)
      : sector === 'Office Admin'
        ? pick(rng, ADMIN_ROLES)
        : pick(rng, RETAIL_ROLES);
    const company = COMPANIES[i % COMPANIES.length] + (i >= COMPANIES.length * 4 ? companySuffix : '');

    const locRoll = rng();
    const locationRaw = locRoll < 0.10
      ? pick(rng, LOCAL_LOCATIONS)
      : locRoll < 0.85
        ? pick(rng, TRANSIT_LOCATIONS)
        : pick(rng, OUTER_LOCATIONS);

    const portalRoll = rng();
    let portal: string;
    let label: string;
    let externalId: string | null;
    let canonicalUrl: string;
    let jobId: string;
    if (portalRoll < 0.75) {
      const seekId = String(95000000 + i * 17 + Math.floor(rng() * 10));
      portal = 'SEEK';
      label = i % 5 === 0 ? 'SEEK Grads' : 'SEEK';
      externalId = seekId;
      canonicalUrl = `https://www.seek.com.au/job/${seekId}`;
      jobId = `seek-${seekId}`;
    } else if (portalRoll < 0.87) {
      const wfaId = String(2355400000 + i);
      portal = 'Workforce AU';
      label = 'Workforce AU';
      externalId = wfaId;
      canonicalUrl = `https://www.workforceaustralia.gov.au/individuals/jobs/details/${wfaId}`;
      jobId = `wfa-${wfaId}`;
    } else if (portalRoll < 0.97) {
      const liId = String(4483400000 + i);
      portal = 'LinkedIn';
      label = 'LinkedIn';
      externalId = liId;
      canonicalUrl = `https://www.linkedin.com/jobs/view/role-${liId}/`;
      jobId = `li-${liId}`;
    } else {
      const atsId = String(700000 + i);
      portal = i % 2 === 0 ? 'ATS' : 'Other';
      label = portal === 'ATS' ? 'Greenhouse' : 'Portal';
      externalId = null;
      canonicalUrl = portal === 'ATS'
        ? `https://job-boards.greenhouse.io/acme/jobs/${atsId}`
        : `https://careers.example.com/jobs/${atsId}`;
      const digest = createHash('sha1').update(canonicalUrl).digest('hex').slice(0, 12);
      jobId = `${portal.toLowerCase()}-${digest}`;
    }

    const workType = sector === 'Retail' && i % 2 === 0
      ? 'Casual'
      : i % 7 === 0
        ? 'Part time'
        : i % 11 === 0
          ? 'Contract / Temp'
          : 'Full time';

    const isFresh = rng() < 0.75;
    const isUrgent = rng() < 0.03;
    const postedDate = isFresh
      ? addDays(today, -Math.floor(rng() * 18))
      : addDays(today, -(28 + Math.floor(rng() * 35)));
    const closesDate = isUrgent
      ? addDays(today, 1 + Math.floor(rng() * 8))
      : (rng() < 0.2 ? addDays(today, 14 + Math.floor(rng() * 20)) : '');
    const rawMeta = `source: ${label}; ${workType}${postedDate ? `; posted: ${postedDate}` : ''}`;

    const triageRoll = rng();
    const triageStatus = triageRoll < 0.72 ? 'Todo' : triageRoll < 0.88 ? 'Saved' : 'Skip';
    const pipelineStage = rng() < 0.92 ? 'Pending' : 'Processed';

    insertJob.run(
      jobId, portal, externalId, canonicalUrl, company, role,
      locationRaw, workType, postedDate, closesDate, rawMeta,
      triageStatus, pipelineStage, nowIso, nowIso,
    );

    insertLink.run(jobId, portal, label, canonicalUrl, nowIso);
    if (portal === 'SEEK' && i % 19 === 0) {
      const altWfa = `https://www.workforceaustralia.gov.au/individuals/jobs/details/${2900000000 + i}`;
      insertLink.run(jobId, 'Workforce AU', 'Workforce AU', altWfa, nowIso);
    }

    if (rng() < 0.80) {
      const salaryLabel = pick(rng, SALARIES);
      const teaser = sector === 'Tech'
        ? pick(rng, TECH_TEASERS)
        : `Support daily ${sector.toLowerCase()} operations for ${company} near ${locationRaw}.`;
      const bullets = JSON.stringify([
        'Flexible hybrid options where applicable',
        `Join a collaborative team in ${locationRaw}`,
      ]);
      const classification = sector === 'Tech'
        ? 'Information & Communication Technology'
        : sector === 'Office Admin'
          ? 'Administration & Office Support'
          : 'Retail & Consumer Products';
      const subclassification = sector === 'Tech'
        ? (role.includes('Support') || role.includes('Desk') ? 'Help Desk & IT Support' : 'Developers/Programmers')
        : (sector === 'Office Admin' ? 'Administrative Assistants' : 'Retail Assistants');
      const workArrangement = i % 3 === 0 ? 'Hybrid' : i % 8 === 0 ? 'Remote' : 'On-site';
      const fitOverride = i % 17 === 0 ? Math.round((3.2 + rng() * 1.6) * 10) / 10 : null;
      const jdSummary = fitOverride !== null ? `Evaluated ${fitOverride}/5 (Apply): Deterministic seed evaluation.` : '';

      insertIntel.run(
        jobId, salaryLabel, teaser, bullets, classification, subclassification,
        workArrangement, locationRaw, null, fitOverride, fitOverride, jdSummary,
        0, null, portal === 'SEEK' ? 'seek-v5-api' : 'seed-generator', nowIso,
      );
    }

    if (rng() < 0.12) {
      appCounter += 1;
      const appliedDate = addDays(today, -Math.floor(rng() * 25));
      const status = appCounter % 6 === 0 ? 'Responded' : appCounter % 11 === 0 ? 'Interview' : 'Applied';
      const via = `${portal} (online)`;
      const reqRef = `REQ-${1000 + appCounter}`;
      const res = insertApp.run(
        jobId, appliedDate, company, role, '4.3/5', status, via, canonicalUrl,
        `Ref: ${reqRef} - Applied via ${portal}`, '✅', `0${appCounter}`, nowIso, nowIso,
      );
      const appId = Number(res.lastInsertRowid);

      insertStatusEvent.run(appId, appliedDate, 'Evaluated', 'Applied', 'workbench', `Submitted ${reqRef}`, nowIso);
      if (status !== 'Applied') {
        insertStatusEvent.run(appId, addDays(appliedDate, 3), 'Applied', status, 'workbench', 'Updated status', nowIso);
      }

      if (appCounter % 5 !== 0) {
        const filename = `01-confirmation-${appId}.png`;
        const fakeSha = createHash('sha256').update(`seed-evidence-${appId}`).digest('hex');
        insertEvidence.run(
          appId,
          filename,
          `${appId}/${filename}`,
          'image/png',
          48_000 + ((appId * 1337) % 180_000),
          fakeSha,
          nowIso,
        );
      }
    }
  }

  db.exec('COMMIT;');
} catch (err) {
  db.exec('ROLLBACK;');
  throw err;
}

db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
db.exec('VACUUM;');
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
db.close();

console.log(`Generated ${absOut}: count=${count}, seed=${seed}, applications=${appCounter}`);
