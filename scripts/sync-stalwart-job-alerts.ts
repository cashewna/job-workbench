#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseGenericHtmlJob } from '../backends/ts-hono-app/src/domain/jsonld-parser.ts';
import { parseSeekApiItem } from '../backends/ts-hono-app/src/domain/seek-mapper.ts';
import { makeJobId } from '../backends/ts-hono-app/src/domain/url.ts';
import {
  extractJobLinksFromEmails,
  isJobAlertEmail,
  type AlertEmailInput,
  type ExtractedAlertJobLink,
} from './stalwart-job-alerts-parser.ts';

interface CliOptions {
  apply: boolean;
  sinceDays: number;
  dbPath: string;
  stalwartEnvPath: string;
  stateDir: string;
  seekBaseUrl: string;
  json: boolean;
}

interface EnrichedJobRecord {
  link: ExtractedAlertJobLink;
  jobId: string;
  company: string;
  role: string;
  locationRaw: string;
  workType: string;
  postedDate: string;
  salaryLabel: string;
  teaser: string;
  bulletPointsJson: string;
  classification: string;
  subclassification: string;
  workArrangement: string;
  locationLabel: string;
}

function expandHome(p: string): string {
  if (p.startsWith('~/')) return resolve(homedir(), p.slice(2));
  return resolve(p);
}

function parseEnvFile(envPath: string): Record<string, string> {
  const cfg: Record<string, string> = {};
  for (const rawLine of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const eq = line.indexOf('=');
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    cfg[k] = v;
  }
  return cfg;
}

function parseArgs(argv: readonly string[]): CliOptions {
  let apply = false;
  let sinceDays = 3;
  let dbPath =
    process.env.WORKBENCH_DB_PATH?.trim() ||
    expandHome('~/.local/share/job-workbench/workbench.db');
  let stalwartEnvPath = expandHome('~/.config/job-workbench/personal/stalwart.env');
  let stateDir = expandHome('~/.local/state/job-workbench/stalwart-alerts');
  let seekBaseUrl = (
    process.env.WORKBENCH_SEEK_BASE_URL ||
    'https://au.seek.com/api/jobsearch/v5/search'
  ).trim();
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--apply') apply = true;
    else if (arg === '--dry-run') apply = false;
    else if (arg === '--since-days' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i]!, 10);
      if (Number.isFinite(parsed)) sinceDays = Math.max(1, Math.min(90, parsed));
    } else if (arg === '--db' && argv[i + 1]) {
      dbPath = expandHome(argv[++i]!);
    } else if (arg === '--stalwart-env' && argv[i + 1]) {
      stalwartEnvPath = expandHome(argv[++i]!);
    } else if (arg === '--state-dir' && argv[i + 1]) {
      stateDir = expandHome(argv[++i]!);
    } else if (arg === '--seek-base-url' && argv[i + 1]) {
      seekBaseUrl = argv[++i]!.trim();
    } else if (arg === '--json') {
      json = true;
    }
  }

  return { apply, sinceDays, dbPath, stalwartEnvPath, stateDir, seekBaseUrl, json };
}

async function fetchRecentStalwartEmails(
  envPath: string,
  sinceDays: number,
): Promise<AlertEmailInput[]> {
  if (!existsSync(envPath)) {
    throw new Error(`Stalwart env file not found: ${envPath}`);
  }
  const cfg = parseEnvFile(envPath);
  const baseUrl = (cfg.STALWART_URL || '').replace(/\/+$/, '');
  const user = cfg.STALWART_USER || '';
  const pass = cfg.STALWART_PASS || '';
  if (!baseUrl || !user || !pass) {
    throw new Error(`Missing STALWART_URL, STALWART_USER, or STALWART_PASS in ${envPath}`);
  }

  const authHeader = 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
  const sessionRes = await fetch(`${baseUrl}/.well-known/jmap`, {
    headers: { Authorization: authHeader },
    signal: AbortSignal.timeout(15_000),
  });
  if (!sessionRes.ok) {
    throw new Error(`Stalwart JMAP discovery failed: HTTP ${sessionRes.status}`);
  }
  const session = (await sessionRes.json()) as {
    apiUrl?: string;
    primaryAccounts?: Record<string, string>;
  };
  const apiUrl = session.apiUrl || `${baseUrl}/jmap/`;
  const accountId = session.primaryAccounts?.['urn:ietf:params:jmap:mail'] || 'd';

  async function jmapCall(methodCalls: unknown[]) {
    const res = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
        methodCalls,
      }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) {
      throw new Error(`Stalwart JMAP request failed: HTTP ${res.status}`);
    }
    return (await res.json()) as {
      methodResponses: [string, Record<string, unknown>, string][];
    };
  }

  const mbRes = await jmapCall([['Mailbox/get', { accountId }, 'm0']]);
  const mbList = (mbRes.methodResponses[0]?.[1]?.list as Array<{ id: string; name: string }>) || [];
  const targetBoxIds = mbList
    .filter((m) => m.name === 'Inbox' || m.name === 'Archive')
    .map((m) => m.id);
  if (targetBoxIds.length === 0) return [];

  const afterIso = new Date(Date.now() - sinceDays * 86_400_000).toISOString();
  const mailboxFilter =
    targetBoxIds.length === 1
      ? { inMailbox: targetBoxIds[0] }
      : { operator: 'OR', conditions: targetBoxIds.map((id) => ({ inMailbox: id })) };

  const filter = {
    operator: 'AND',
    conditions: [mailboxFilter, { after: afterIso }],
  };

  const emailRes = await jmapCall([
    [
      'Email/query',
      {
        accountId,
        filter,
        sort: [{ property: 'receivedAt', isAscending: false }],
        limit: 100,
      },
      'q0',
    ],
    [
      'Email/get',
      {
        accountId,
        '#ids': { resultOf: 'q0', name: 'Email/query', path: '/ids' },
        properties: ['id', 'receivedAt', 'from', 'subject', 'preview', 'textBody', 'bodyValues'],
        fetchTextBodyValues: true,
      },
      'e0',
    ],
  ]);

  const emails =
    (emailRes.methodResponses[1]?.[1]?.list as Array<{
      id: string;
      receivedAt: string;
      from?: Array<{ name?: string; email?: string }>;
      subject?: string;
      preview?: string;
      textBody?: Array<{ partId: string }>;
      bodyValues?: Record<string, { value: string }>;
    }>) || [];

  return emails.map((e) => {
    const frm = e.from?.[0];
    const fromStr = frm?.name ? `${frm.name} <${frm.email || ''}>` : frm?.email || '';
    const partId = e.textBody?.[0]?.partId;
    const bodyText = (partId && e.bodyValues?.[partId]?.value) || e.preview || '';
    return {
      id: `stalwart:${e.id}`,
      date: (e.receivedAt || '').slice(0, 10),
      from: fromStr,
      subject: e.subject || '',
      body: bodyText,
    };
  });
}

async function enrichLink(
  link: ExtractedAlertJobLink,
  seekBaseUrl: string,
): Promise<EnrichedJobRecord | null> {
  if (link.portal === 'SEEK' && link.externalId) {
    try {
      const target = new URL(seekBaseUrl);
      target.searchParams.set('siteKey', 'AU-Main');
      target.searchParams.set('jobId', link.externalId);
      const res = await fetch(target.toString(), { signal: AbortSignal.timeout(12_000) });
      if (!res.ok) return null;
      const body = (await res.json()) as { data?: Array<Record<string, unknown>> };
      const item = Array.isArray(body.data) ? body.data[0] : undefined;
      if (!item) return null;
      const mapped = parseSeekApiItem(item, link.externalId);
      if (!mapped.role) return null;
      return {
        link,
        jobId: makeJobId(link.externalId, link.portal, link.canonicalUrl, mapped.company, mapped.role),
        company: mapped.company || 'Undisclosed employer',
        role: mapped.role,
        locationRaw: mapped.location || 'Sydney NSW',
        workType: mapped.workType || 'Not specified',
        postedDate: mapped.postedDate || link.emailDate || '',
        salaryLabel: mapped.salaryLabel,
        teaser: mapped.teaser,
        bulletPointsJson: JSON.stringify(mapped.bulletPoints ?? []),
        classification: mapped.classification,
        subclassification: mapped.subclassification,
        workArrangement: mapped.workArrangement,
        locationLabel: mapped.location,
      };
    } catch {
      return null;
    }
  }

  try {
    const res = await fetch(link.canonicalUrl, {
      headers: { accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const parsed = parseGenericHtmlJob(html);
    if (!parsed.fetched || !parsed.role) return null;
    const company = parsed.company || 'Undisclosed employer';
    return {
      link,
      jobId: makeJobId(null, link.portal, link.canonicalUrl, company, parsed.role),
      company,
      role: parsed.role,
      locationRaw: parsed.location || 'Sydney NSW',
      workType: parsed.workType || 'Not specified',
      postedDate: parsed.postedDate || link.emailDate || '',
      salaryLabel: '',
      teaser: parsed.teaser,
      bulletPointsJson: '[]',
      classification: '',
      subclassification: '',
      workArrangement: '',
      locationLabel: parsed.location,
    };
  } catch {
    return null;
  }
}

async function mapConcurrent<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      results[idx] = await fn(items[idx]!);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function writeObservabilityState(
  stateDir: string,
  matchedAlertEmails: number,
  summaryLine: string,
): void {
  mkdirSync(stateDir, { recursive: true });
  const nowSec = Math.floor(Date.now() / 1000);
  writeFileSync(join(stateDir, 'last-success.ts'), `${nowSec}\n`, 'utf8');
  writeFileSync(join(stateDir, 'last-success-info'), `${summaryLine}\n`, 'utf8');

  const lastAlertPath = join(stateDir, 'last-alert-seen.ts');
  const sunsetMarkerPath = join(stateDir, 'sunset-notified');
  if (matchedAlertEmails > 0) {
    writeFileSync(lastAlertPath, `${nowSec}\n`, 'utf8');
    if (existsSync(sunsetMarkerPath)) {
      rmSync(sunsetMarkerPath, { force: true });
    }
  } else if (!existsSync(lastAlertPath)) {
    writeFileSync(lastAlertPath, `${nowSec}\n`, 'utf8');
  }
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (!existsSync(opts.dbPath)) {
    throw new Error(`Workbench DB not found: ${opts.dbPath}`);
  }

  const recentEmails = await fetchRecentStalwartEmails(opts.stalwartEnvPath, opts.sinceDays);
  const alertEmails = recentEmails.filter((e) => isJobAlertEmail(e));
  const extractedLinks = extractJobLinksFromEmails(alertEmails);

  const db = new DatabaseSync(opts.dbPath);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');

  const findById = db.prepare('SELECT id FROM jobs WHERE id = ? LIMIT 1');
  const findByUrl = db.prepare('SELECT id FROM jobs WHERE canonical_url = ? LIMIT 1');
  const findByExt = db.prepare(
    'SELECT id FROM jobs WHERE portal = ? AND external_id = ? LIMIT 1',
  );

  const newLinks: ExtractedAlertJobLink[] = [];
  let duplicateCount = 0;

  for (const link of extractedLinks) {
    const candidateId = makeJobId(link.externalId, link.portal, link.canonicalUrl, '', '');
    const exists =
      findById.get(candidateId) ||
      findByUrl.get(link.canonicalUrl) ||
      (link.externalId ? findByExt.get(link.portal, link.externalId) : undefined);
    if (exists) {
      duplicateCount += 1;
    } else {
      newLinks.push(link);
    }
  }

  const enriched = await mapConcurrent(newLinks, 4, (link) =>
    enrichLink(link, opts.seekBaseUrl),
  );
  const validRecords = enriched.filter((r): r is EnrichedJobRecord => r !== null);
  const skippedCount = newLinks.length - validRecords.length;

  let addedCount = 0;
  if (opts.apply) {
    const nowIso = new Date().toISOString();
    const insertJob = db.prepare(`
      INSERT INTO jobs (
        id, portal, external_id, canonical_url, company, role, location_raw,
        work_type, posted_date, closes_date, raw_meta, triage_status, pipeline_stage,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, 'Todo', 'Pending', ?, ?)
    `);
    const insertLink = db.prepare(`
      INSERT OR IGNORE INTO job_links (job_id, portal, label, url, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    const insertIntel = db.prepare(`
      INSERT OR IGNORE INTO job_intel (
        job_id, salary_label, teaser, bullet_points_json, classification,
        subclassification, work_arrangement, location_label, source, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'stalwart-job-alert', ?)
    `);
    const insertScrapeRun = db.prepare(`
      INSERT INTO scrape_runs (
        portal, since_days, dry_run, status, fetched_count, added_count,
        duplicate_count, error_message, started_at, finished_at
      ) VALUES ('Stalwart Alerts', ?, 0, 'succeeded', ?, ?, ?, '', ?, ?)
    `);

    db.exec('BEGIN');
    try {
      for (const rec of validRecords) {
        const already =
          findById.get(rec.jobId) ||
          findByUrl.get(rec.link.canonicalUrl) ||
          (rec.link.externalId ? findByExt.get(rec.link.portal, rec.link.externalId) : undefined);
        if (already) {
          duplicateCount += 1;
          continue;
        }
        const rawMeta = `source: Stalwart Job Alert (${rec.link.emailSubject.slice(0, 80)})`;
        insertJob.run(
          rec.jobId,
          rec.link.portal,
          rec.link.externalId,
          rec.link.canonicalUrl,
          rec.company,
          rec.role,
          rec.locationRaw,
          rec.workType,
          rec.postedDate,
          rawMeta,
          nowIso,
          nowIso,
        );
        insertLink.run(
          rec.jobId,
          rec.link.portal,
          rec.link.portal,
          rec.link.canonicalUrl,
          nowIso,
        );
        insertIntel.run(
          rec.jobId,
          rec.salaryLabel,
          rec.teaser,
          rec.bulletPointsJson,
          rec.classification,
          rec.subclassification,
          rec.workArrangement,
          rec.locationLabel,
          nowIso,
        );
        addedCount += 1;
      }
      insertScrapeRun.run(
        opts.sinceDays,
        extractedLinks.length,
        addedCount,
        duplicateCount,
        nowIso,
        nowIso,
      );
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const infoLine = `${nowIso} emails=${alertEmails.length} extracted=${extractedLinks.length} added=${addedCount} duplicates=${duplicateCount} skipped=${skippedCount}`;
    writeObservabilityState(opts.stateDir, alertEmails.length, infoLine);
  }

  const summary = {
    mode: opts.apply ? 'apply' : 'dry-run',
    sinceDays: opts.sinceDays,
    recentEmails: recentEmails.length,
    alertEmails: alertEmails.length,
    extractedLinks: extractedLinks.length,
    duplicates: duplicateCount,
    skippedExpiredOrUnparsed: skippedCount,
    toAdd: validRecords.length,
    added: addedCount,
    sampleNewJobs: validRecords.slice(0, 10).map((r) => ({
      id: r.jobId,
      portal: r.link.portal,
      company: r.company,
      role: r.role,
      location: r.locationRaw,
      url: r.link.canonicalUrl,
    })),
  };

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(
      `[stalwart-job-alerts] mode=${summary.mode} emails=${summary.alertEmails}/${summary.recentEmails} links=${summary.extractedLinks} dup=${summary.duplicates} skipped=${summary.skippedExpiredOrUnparsed} ${opts.apply ? `added=${summary.added}` : `wouldAdd=${summary.toAdd}`}`,
    );
  }
}

main().catch((err) => {
  console.error(`[stalwart-job-alerts] ERROR: ${(err as Error).message}`);
  process.exit(1);
});
