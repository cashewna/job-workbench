#!/usr/bin/env bun
/**
 * One-way, read-only importer from an external career-ops directory into
 * job-workbench's shared SQLite schema (`db/migrations/V*.sql`).
 * Never mutates anything inside the source career-ops directory.
 *
 * Usage:
 *   bun db/seed/import_career_ops.ts --source <path/to/career-ops> --out <path.db> [--today 2026-12-01]
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../..');
const MIGRATIONS_DIR = join(REPO_ROOT, 'db/migrations');

const MIME_BY_EXT = new Map<string, string>([
  ['.pdf', 'application/pdf'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['.doc', 'application/msword'],
  ['.rtf', 'application/rtf'],
]);

interface ImportOptions {
  source: string;
  outPath: string;
  today: string;
}

interface RawPipelineEntry {
  url: string;
  portal: string;
  linkLabel?: string;
  seekId?: string | null;
  company: string;
  role: string;
  location?: string;
  workType?: string;
  posted?: string;
  closes?: string;
  rawMeta?: string;
}

interface JdIntelRecord {
  id?: string;
  salaryLabel?: string;
  teaser?: string;
  bulletPoints?: string[];
  classification?: string;
  subclassification?: string;
  workArrangement?: string;
  locationLabel?: string;
  resolvedLocation?: string | null;
  fitScore?: number;
  ofertaScore?: number;
  jdSummary?: string;
  closed?: boolean;
  licenceRisk?: boolean;
  source?: string;
}

interface AppRowRecord {
  id: number;
  date: string;
  company: string;
  role: string;
  score: string;
  status: string;
  pdf: string;
  report: string;
  notes: string;
  url: string;
  via: string;
}

interface SrcStatusEvent {
  app_id: number;
  status: string;
  date: string;
  source: string;
}

interface ParserModule {
  parsePipelineText(md: string): RawPipelineEntry[];
  parseTrackerText(md: string): {
    byCompanyRole: Map<string, { num: number; company: string; role: string; score: string; status: string; url: string }>;
  };
  normalizeSeekUrl(url: string): { seekId?: string | null };
}

function parseArgs(argv: string[]): ImportOptions {
  const out: ImportOptions = {
    source: process.env.CAREER_OPS_SOURCE || '',
    outPath: '',
    today: '2026-12-01',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--source' && i + 1 < argv.length) out.source = argv[++i];
    else if (a === '--out' && i + 1 < argv.length) out.outPath = argv[++i];
    else if (a === '--today' && i + 1 < argv.length) out.today = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log('Usage: bun db/seed/import_career_ops.ts --source <career-ops-dir> --out <path.db> [--today 2026-12-01]');
      process.exit(0);
    } else {
      throw new Error(`Unknown or incomplete argument: ${a}`);
    }
  }
  if (!out.source) throw new Error('--source <career-ops-dir> (or CAREER_OPS_SOURCE env) is required');
  if (!out.outPath) throw new Error('--out <path.db> is required');
  return out;
}

function normKey(company: string, role: string): string {
  const c = String(company || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const r = String(role || '').toLowerCase().replace(/\[[^\]]+\]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  return `${c}::${r}`;
}

function makeJobId(raw: RawPipelineEntry): string {
  if (raw.seekId) return `seek-${raw.seekId}`;
  const wfaMatch = String(raw.url || '').match(/workforceaustralia\.gov\.au\/individuals\/jobs\/details\/(\d+)/i);
  if (wfaMatch) return `wfa-${wfaMatch[1]}`;
  const liMatch = String(raw.url || '').match(/linkedin\.com\/jobs\/view\/(?:[^/?#]*-)?(\d+)/i);
  if (liMatch) return `li-${liMatch[1]}`;
  const portalSlug = String(raw.portal || 'job').toLowerCase().replace(/[^a-z0-9]+/g, '') || 'job';
  const digest = createHash('sha1').update(String(raw.url || `${raw.company}::${raw.role}`)).digest('hex').slice(0, 12);
  return `${portalSlug}-${digest}`;
}

function extractExternalId(raw: RawPipelineEntry): string | null {
  if (raw.seekId) return raw.seekId;
  const url = String(raw.url || '');
  const wfaMatch = url.match(/workforceaustralia\.gov\.au\/individuals\/jobs\/details\/(\d+)/i);
  if (wfaMatch) return wfaMatch[1];
  const liMatch = url.match(/linkedin\.com\/jobs\/view\/(?:[^/?#]*-)?(\d+)/i);
  if (liMatch) return liMatch[1];
  return null;
}

function extractHref(cell: string): string {
  const m = String(cell || '').match(/\((https?:\/\/[^)]+)\)/);
  if (m) return m[1].trim();
  const raw = String(cell || '').trim();
  return /^https?:\/\//i.test(raw) ? raw : '';
}

const { source, outPath, today } = parseArgs(process.argv.slice(2));
const sourceRoot = resolve(source);
const absOut = resolve(process.cwd(), outPath);
const parserUrl = pathToFileURL(join(sourceRoot, 'data/workbench/parser.mjs')).href;
const { parsePipelineText, parseTrackerText, normalizeSeekUrl } = (await import(parserUrl)) as ParserModule;

mkdirSync(dirname(absOut), { recursive: true });
for (const suffix of ['', '-wal', '-shm']) {
  if (existsSync(absOut + suffix)) rmSync(absOut + suffix, { force: true });
}

const pipelinePath = join(sourceRoot, 'data/pipeline.md');
const trackerMdPath = join(sourceRoot, 'data/applications.md');
const trackerDbPath = join(sourceRoot, 'data/applications.db');
const stateJsonPath = join(sourceRoot, 'data/workbench/state.json');
const jdIntelJsonPath = join(sourceRoot, 'data/workbench/jd-intel.json');
const cacheHttpDir = join(sourceRoot, 'data/cache/http');
const statusLogPath = join(sourceRoot, 'data/status-log.tsv');
const evidenceRoot = join(sourceRoot, 'data/evidence');

const pipelineMd = existsSync(pipelinePath) ? readFileSync(pipelinePath, 'utf8') : '';
const rawEntries = parsePipelineText(pipelineMd);

let triageState: Record<string, string> = {};
if (existsSync(stateJsonPath)) {
  try {
    triageState = (JSON.parse(readFileSync(stateJsonPath, 'utf8')) as Record<string, string>) || {};
  } catch {
    triageState = {};
  }
}

const intelMap: {
  bySeekId: Record<string, JdIntelRecord>;
  byWfaId: Record<string, JdIntelRecord>;
  byLiId: Record<string, JdIntelRecord>;
} = { bySeekId: {}, byWfaId: {}, byLiId: {} };

if (existsSync(jdIntelJsonPath)) {
  const parsed = JSON.parse(readFileSync(jdIntelJsonPath, 'utf8')) as Partial<typeof intelMap>;
  if (parsed?.bySeekId) Object.assign(intelMap.bySeekId, parsed.bySeekId);
  if (parsed?.byWfaId) Object.assign(intelMap.byWfaId, parsed.byWfaId);
  if (parsed?.byLiId) Object.assign(intelMap.byLiId, parsed.byLiId);
}

if (existsSync(cacheHttpDir)) {
  for (const name of readdirSync(cacheHttpDir)) {
    try {
      const outer = JSON.parse(readFileSync(join(cacheHttpDir, name), 'utf8')) as { body?: unknown };
      const body = (typeof outer?.body === 'string' ? JSON.parse(outer.body) : outer?.body) as {
        data?: Array<Record<string, unknown>>;
      };
      const rows = Array.isArray(body?.data) ? body.data : [];
      for (const it of rows) {
        const id = it?.id != null ? String(it.id) : '';
        if (!id || intelMap.bySeekId[id]) continue;
        const classifications = Array.isArray(it.classifications) ? it.classifications : [];
        const cls = (classifications[0] ?? {}) as {
          subclassification?: { description?: string };
          classification?: { description?: string };
        };
        const locations = Array.isArray(it.locations) ? it.locations : [];
        const loc = (locations[0] ?? {}) as { label?: string };
        const clean = (s: unknown): string => String(s || '').replace(/\s+/g, ' ').trim();
        const workArrangements = (it.workArrangements ?? {}) as { displayText?: string };
        intelMap.bySeekId[id] = {
          id,
          salaryLabel: clean(it.salaryLabel),
          bulletPoints: Array.isArray(it.bulletPoints) ? it.bulletPoints.map(clean).filter(Boolean) : [],
          teaser: clean(it.teaser),
          subclassification: clean(cls?.subclassification?.description),
          classification: clean(cls?.classification?.description),
          workArrangement: clean(workArrangements?.displayText),
          locationLabel: clean(loc?.label),
          source: 'seek-v5-cache',
        };
      }
    } catch {
      /* skip unreadable cache entry */
    }
  }
}

function findIntel(raw: RawPipelineEntry): JdIntelRecord | null {
  if (raw.seekId && intelMap.bySeekId[raw.seekId]) return intelMap.bySeekId[raw.seekId];
  const url = String(raw.url || '');
  const wfaMatch = url.match(/workforceaustralia\.gov\.au\/individuals\/jobs\/details\/(\d+)/i);
  if (wfaMatch && intelMap.byWfaId[wfaMatch[1]]) return intelMap.byWfaId[wfaMatch[1]];
  const liMatch = url.match(/linkedin\.com\/jobs\/view\/(?:[^/?#]*-)?(\d+)/i);
  if (liMatch && intelMap.byLiId[liMatch[1]]) return intelMap.byLiId[liMatch[1]];
  return null;
}

const db = new DatabaseSync(absOut);
const migrationFiles = readdirSync(MIGRATIONS_DIR).filter((f) => /^V\d+__.*\.sql$/i.test(f)).sort();
for (const mf of migrationFiles) {
  db.exec(readFileSync(join(MIGRATIONS_DIR, mf), 'utf8'));
}
db.exec('PRAGMA foreign_keys = ON;');

const nowIso = `${today}T09:00:00Z`;
const insertJob = db.prepare(`
  INSERT INTO jobs (
    id, portal, external_id, canonical_url, company, role,
    location_raw, work_type, posted_date, closes_date, raw_meta,
    triage_status, pipeline_stage, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const updateJobCloses = db.prepare('UPDATE jobs SET closes_date = ? WHERE id = ?');
const insertLink = db.prepare('INSERT OR IGNORE INTO job_links (job_id, portal, label, url, created_at) VALUES (?, ?, ?, ?, ?)');
const insertIntel = db.prepare(`
  INSERT OR REPLACE INTO job_intel (
    job_id, salary_label, teaser, bullet_points_json, classification,
    subclassification, work_arrangement, location_label, resolved_loc_ovr,
    fit_score_ovr, oferta_score, jd_summary, closed, licence_risk_ovr,
    source, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const insertApp = db.prepare(`
  INSERT INTO applications (
    id, job_id, applied_date, company, role, score_label, status,
    via, url, notes, pdf_status, report_ref, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const insertStatusEvent = db.prepare(`
  INSERT INTO status_events (
    application_id, event_date, from_status, to_status, source, note, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
`);
const insertEvidence = db.prepare(`
  INSERT OR IGNORE INTO evidence_files (
    application_id, filename, storage_rel_path, mime_type, size_bytes, sha256, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
`);

interface TrackedJobRef {
  id: string;
  closes?: string;
}

const bySeek = new Map<string, TrackedJobRef>();
const byTitle = new Map<string, TrackedJobRef>();
const byUrl = new Map<string, TrackedJobRef>();
const bySeekIdToJobId = new Map<string, string>();
const byWfaIdToJobId = new Map<string, string>();
const byCompanyRoleToJobId = new Map<string, string>();
let importedJobs = 0;

db.exec('BEGIN;');
try {
  for (const raw of rawEntries) {
    let existingId: TrackedJobRef | undefined;
    if (raw.seekId && bySeek.has(raw.seekId)) {
      existingId = bySeek.get(raw.seekId);
    } else if (byUrl.has(raw.url)) {
      existingId = byUrl.get(raw.url);
    } else if (!/undisclosed|private advertiser/i.test(raw.company)) {
      const ck = normKey(raw.company, raw.role);
      if (byTitle.has(ck)) existingId = byTitle.get(ck);
    }

    if (existingId) {
      insertLink.run(existingId.id, raw.portal, raw.linkLabel || raw.portal, raw.url, nowIso);
      if (!existingId.closes && raw.closes) {
        existingId.closes = raw.closes;
        updateJobCloses.run(raw.closes, existingId.id);
      }
      continue;
    }

    const jobId = makeJobId(raw);
    const extId = extractExternalId(raw);
    const rawTriage = triageState[jobId];
    const triageStatus = (rawTriage === 'Saved' || rawTriage === 'Skip') ? rawTriage : 'Todo';
    const rec: TrackedJobRef = { id: jobId, closes: raw.closes };

    insertJob.run(
      jobId, raw.portal, extId, raw.url, raw.company, raw.role,
      raw.location || 'Sydney NSW', raw.workType || 'Not specified',
      raw.posted || '', raw.closes || '', raw.rawMeta || '',
      triageStatus, 'Pending', nowIso, nowIso,
    );
    insertLink.run(jobId, raw.portal, raw.linkLabel || raw.portal, raw.url, nowIso);

    if (raw.seekId) {
      bySeek.set(raw.seekId, rec);
      bySeekIdToJobId.set(raw.seekId, jobId);
    }
    const wfaM = raw.url.match(/workforceaustralia\.gov\.au\/individuals\/jobs\/details\/(\d+)/i);
    if (wfaM) byWfaIdToJobId.set(wfaM[1], jobId);
    byUrl.set(raw.url.replace(/\/+$/, ''), rec);
    byUrl.set(raw.url.replace(/[?#].*$/, '').replace(/\/+$/, ''), rec);
    if (!/undisclosed|private advertiser/i.test(raw.company)) {
      const ck = normKey(raw.company, raw.role);
      byTitle.set(ck, rec);
      byCompanyRoleToJobId.set(ck, jobId);
    }

    const jd = findIntel(raw);
    if (jd) {
      insertIntel.run(
        jobId,
        String(jd.salaryLabel || ''),
        String(jd.teaser || ''),
        JSON.stringify(Array.isArray(jd.bulletPoints) ? jd.bulletPoints : []),
        String(jd.classification || ''),
        String(jd.subclassification || ''),
        String(jd.workArrangement || ''),
        String(jd.locationLabel || ''),
        jd.resolvedLocation ?? null,
        typeof jd.fitScore === 'number' ? jd.fitScore : null,
        typeof jd.ofertaScore === 'number' ? jd.ofertaScore : null,
        String(jd.jdSummary || ''),
        jd.closed ? 1 : 0,
        typeof jd.licenceRisk === 'boolean' ? (jd.licenceRisk ? 1 : 0) : null,
        String(jd.source || 'career-ops-import'),
        nowIso,
      );
    }
    importedJobs += 1;
  }

  let appRows: AppRowRecord[] = [];
  let srcEvents: SrcStatusEvent[] = [];
  if (existsSync(trackerDbPath)) {
    const srcDb = new DatabaseSync(trackerDbPath, { readOnly: true });
    try {
      const cols = srcDb.prepare('SELECT id, date, company, role, score, status, pdf, report, notes, extras FROM applications ORDER BY id').all() as Array<{
        id: number;
        date: string;
        company: string;
        role: string;
        score: string;
        status: string;
        pdf: string;
        report: string;
        notes: string;
        extras: string;
      }>;
      const headerRow = srcDb.prepare('SELECT value FROM meta WHERE key = ?').get('md_header') as { value?: string } | undefined;
      const headerCols = String(headerRow?.value || '').split('|').slice(1, -1).map((c) => c.trim().toLowerCase());
      const urlIdx = headerCols.indexOf('url');
      const viaIdx = headerCols.findIndex((c) => c === 'via' || c === 'applied via');
      appRows = cols.map((r) => {
        let extras: Record<string, unknown> = {};
        try {
          extras = (JSON.parse(r.extras || '{}') as Record<string, unknown>) || {};
        } catch {
          extras = {};
        }
        const urlCell = urlIdx >= 0 ? String(extras[urlIdx] || '') : String(extras[9] || '');
        const viaCell = viaIdx >= 0 ? String(extras[viaIdx] || '') : String(extras[8] || '');
        return {
          id: r.id,
          date: r.date,
          company: r.company,
          role: r.role,
          score: r.score,
          status: String(r.status || '').replace(/\*\*/g, '').trim(),
          pdf: r.pdf,
          report: r.report,
          notes: r.notes || '',
          url: extractHref(urlCell),
          via: viaCell,
        };
      });
      try {
        srcEvents = srcDb.prepare('SELECT app_id, status, date, source FROM status_events ORDER BY id').all() as unknown as SrcStatusEvent[];
      } catch {
        srcEvents = [];
      }
    } finally {
      srcDb.close();
    }
  } else if (existsSync(trackerMdPath)) {
    const parsed = parseTrackerText(readFileSync(trackerMdPath, 'utf8'));
    const seenIds = new Set<number>();
    for (const rec of parsed.byCompanyRole.values()) {
      if (seenIds.has(rec.num)) continue;
      seenIds.add(rec.num);
      appRows.push({
        id: rec.num,
        date: today,
        company: rec.company,
        role: rec.role,
        score: rec.score,
        status: rec.status,
        pdf: '',
        report: '',
        notes: '',
        url: rec.url,
        via: '',
      });
    }
  }

  let importedApps = 0;
  for (const r of appRows) {
    const cleanUrl = r.url || '';
    const norm = cleanUrl ? normalizeSeekUrl(cleanUrl) : null;
    const wfaM = cleanUrl.match(/workforceaustralia\.gov\.au\/individuals\/jobs\/details\/(\d+)/i);
    const matchedJobId = (cleanUrl && (byUrl.get(cleanUrl.replace(/\/+$/, ''))?.id || byUrl.get(cleanUrl.replace(/[?#].*$/, '').replace(/\/+$/, ''))?.id))
      || (norm?.seekId && bySeekIdToJobId.get(norm.seekId))
      || (wfaM && byWfaIdToJobId.get(wfaM[1]))
      || byCompanyRoleToJobId.get(normKey(r.company, r.role))
      || null;

    insertApp.run(
      r.id, matchedJobId, r.date || today, r.company, r.role,
      r.score || '', r.status || 'Applied', r.via || '', cleanUrl,
      r.notes || '', r.pdf || '', r.report || '', nowIso, nowIso,
    );
    importedApps += 1;

    const evDir = join(evidenceRoot, String(r.id));
    if (existsSync(evDir)) {
      for (const fname of readdirSync(evDir).sort()) {
        if (fname.startsWith('.')) continue;
        const absFile = join(evDir, fname);
        const st = statSync(absFile);
        if (!st.isFile() || st.size <= 0 || st.size > 3145728) continue;
        const ext = extname(fname).toLowerCase();
        const mime = MIME_BY_EXT.get(ext) || 'application/octet-stream';
        const sha256 = createHash('sha256').update(readFileSync(absFile)).digest('hex');
        insertEvidence.run(r.id, fname, `${r.id}/${fname}`, mime, st.size, sha256, nowIso);
      }
    }
  }

  const appIdSet = new Set(appRows.map((a) => a.id));
  if (existsSync(statusLogPath)) {
    for (const line of readFileSync(statusLogPath, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split('\t');
      if (parts.length < 4) continue;
      const appId = parseInt(parts[0], 10);
      if (!appIdSet.has(appId)) continue;
      insertStatusEvent.run(appId, parts[1] || today, parts[2] || '', parts[3] || 'Applied', parts[4] || 'status-log', parts[5] || '', nowIso);
    }
  } else {
    for (const ev of srcEvents) {
      if (!appIdSet.has(ev.app_id)) continue;
      insertStatusEvent.run(ev.app_id, ev.date || today, '', ev.status || 'Applied', ev.source || 'sync', '', nowIso);
    }
  }

  db.exec('COMMIT;');
  console.log(`Imported into ${absOut}: jobs=${importedJobs}, applications=${importedApps}`);
} catch (err) {
  db.exec('ROLLBACK;');
  throw err;
} finally {
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  db.exec('VACUUM;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  db.close();
}
