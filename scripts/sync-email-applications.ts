#!/usr/bin/env bun
import { Database } from 'bun:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import {
  classifyEmail,
  deduplicateEvents,
  reconcileWithDatabase,
  type ClassifiedApplicationEmail,
  type ExistingApplicationRow,
  type RawEmailMessage,
} from './email-sync-classifier.ts';

interface CliOptions {
  apply: boolean;
  gmail: boolean;
  stalwart: boolean;
  since: string;
  dbPath: string;
  stalwartEnvPath: string;
  json: boolean;
}

function expandHome(p: string): string {
  if (p.startsWith('~/')) return resolve(homedir(), p.slice(2));
  return resolve(p);
}

function parseArgs(argv: readonly string[]): CliOptions {
  let apply = false;
  let gmail = true;
  let stalwart = true;
  let since = '';
  let dbPath =
    process.env.WORKBENCH_DB_PATH?.trim() ||
    expandHome('~/.local/share/job-workbench/workbench.db');
  let stalwartEnvPath = expandHome('~/.config/job-workbench/personal/stalwart.env');
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--apply') apply = true;
    else if (arg === '--dry-run') apply = false;
    else if (arg === '--gmail-only') {
      gmail = true;
      stalwart = false;
    } else if (arg === '--stalwart-only') {
      gmail = false;
      stalwart = true;
    } else if (arg === '--since' && argv[i + 1]) {
      since = argv[++i]!.trim();
    } else if (arg === '--db' && argv[i + 1]) {
      dbPath = expandHome(argv[++i]!);
    } else if (arg === '--stalwart-env' && argv[i + 1]) {
      stalwartEnvPath = expandHome(argv[++i]!);
    } else if (arg === '--json') {
      json = true;
    }
  }

  return { apply, gmail, stalwart, since, dbPath, stalwartEnvPath, json };
}

function toIsoDate(rawDate: string): string {
  const trimmed = rawDate.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function parseGmailReadOutput(output: string, queryTag: string): RawEmailMessage[] {
  const blocks = output.split(/\n?--- Message \d+ ---\r?\n/);
  const messages: RawEmailMessage[] = [];

  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i]!;
    const sepIdx = block.search(/\r?\n---\r?\n/);
    if (sepIdx === -1) continue;

    const headerPart = block.slice(0, sepIdx);
    const body = block.slice(sepIdx).replace(/^\r?\n---\r?\n/, '').trim();

    let from = '';
    let subject = '';
    let date = '';
    for (const line of headerPart.split(/\r?\n/)) {
      if (line.startsWith('From:')) from = line.slice(5).trim();
      else if (line.startsWith('Subject:')) subject = line.slice(8).trim();
      else if (line.startsWith('Date:')) date = line.slice(5).trim();
    }

    if (!from && !subject) continue;
    const isoDate = toIsoDate(date);
    messages.push({
      source: 'gmail',
      id: `gmail:${queryTag}:${isoDate}:${subject.slice(0, 40)}`,
      date: isoDate,
      from,
      subject,
      body,
    });
  }

  return messages;
}

function fetchGmailMessages(): RawEmailMessage[] {
  const queries: readonly { tag: string; q: string }[] = [
    {
      tag: 'confirm',
      q: '("your application was sent" OR "application was submitted" OR "thank you for applying" OR "thank you for your application" OR "application received" OR "we received your application" OR "you applied for") -from:jobalerts-noreply@linkedin.com -from:jobalert.indeed.com -from:match.indeed.com -subject:"Job Alert" -subject:"Strong applicant"',
    },
    {
      tag: 'outcome',
      q: '("application update" OR "application outcome" OR "unfortunately" OR "not moving forward" OR "not been successful" OR "unsuccessful" OR "unlikely to progress" OR "other applicants" OR "other candidates" OR "regret to advise" OR "regret to inform") (application OR position OR role OR candidate OR interview) -from:jobalerts-noreply@linkedin.com -from:jobalert.indeed.com -from:match.indeed.com',
    },
    {
      tag: 'interview',
      q: '("invite to interview" OR "invitation to interview" OR "interview invitation" OR "online assessment" OR "coding challenge" OR "technical assessment" OR "offer of employment") -from:jobalerts-noreply@linkedin.com -from:jobalert.indeed.com -from:match.indeed.com',
    },
  ];

  const all: RawEmailMessage[] = [];
  for (const item of queries) {
    const proc = Bun.spawnSync(['gmail', 'readonly', 'read', item.q, '--max', '50'], {
      stdout: 'pipe',
      stderr: 'pipe',
    });
    if (proc.exitCode !== 0) {
      const errText = new TextDecoder().decode(proc.stderr).trim();
      throw new Error(`gmail readonly read failed (${item.tag}): ${errText}`);
    }
    const stdout = new TextDecoder().decode(proc.stdout);
    all.push(...parseGmailReadOutput(stdout, item.tag));
  }
  return all;
}

async function fetchStalwartMessages(envPath: string): Promise<RawEmailMessage[]> {
  if (!existsSync(envPath)) {
    throw new Error(`Stalwart env file not found: ${envPath}`);
  }

  const cfg: Record<string, string> = {};
  for (const rawLine of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const eq = line.indexOf('=');
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    cfg[k] = v;
  }

  const baseUrl = (cfg.STALWART_URL || 'https://mail.khong.dev').replace(/\/+$/, '');
  const user = cfg.STALWART_USER || '';
  const pass = cfg.STALWART_PASS || '';
  if (!user || !pass) {
    throw new Error(`Missing STALWART_USER or STALWART_PASS in ${envPath}`);
  }

  const authHeader = 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');

  const sessionRes = await fetch(`${baseUrl}/.well-known/jmap`, {
    headers: { Authorization: authHeader },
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
    });
    if (!res.ok) {
      throw new Error(`Stalwart JMAP request failed: HTTP ${res.status}`);
    }
    return (await res.json()) as { methodResponses: [string, Record<string, unknown>, string][] };
  }

  const mbRes = await jmapCall([['Mailbox/get', { accountId }, 'm0']]);
  const mbList = (mbRes.methodResponses[0]?.[1]?.list as Array<{ id: string; name: string }>) || [];
  const targetBoxIds = mbList
    .filter((m) => m.name === 'Inbox' || m.name === 'Archive')
    .map((m) => m.id);

  if (targetBoxIds.length === 0) return [];

  const filter =
    targetBoxIds.length === 1
      ? { inMailbox: targetBoxIds[0] }
      : { operator: 'OR', conditions: targetBoxIds.map((id) => ({ inMailbox: id })) };

  const emailRes = await jmapCall([
    [
      'Email/query',
      {
        accountId,
        filter,
        sort: [{ property: 'receivedAt', isAscending: false }],
        limit: 200,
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
      source: 'stalwart',
      id: `stalwart:${e.id}`,
      date: (e.receivedAt || '').slice(0, 10),
      from: fromStr,
      subject: e.subject || '',
      body: bodyText,
    };
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!existsSync(opts.dbPath)) {
    throw new Error(`Database not found: ${opts.dbPath}`);
  }

  const rawMessages: RawEmailMessage[] = [];
  if (opts.stalwart) {
    rawMessages.push(...(await fetchStalwartMessages(opts.stalwartEnvPath)));
  }
  if (opts.gmail) {
    rawMessages.push(...fetchGmailMessages());
  }

  const filteredRaw = opts.since
    ? rawMessages.filter((m) => m.date >= opts.since)
    : rawMessages;

  const classified: ClassifiedApplicationEmail[] = [];
  for (const raw of filteredRaw) {
    const c = classifyEmail(raw);
    if (c) classified.push(c);
  }
  const events = deduplicateEvents(classified);

  const db = new Database(opts.dbPath, opts.apply ? undefined : { readonly: true });
  try {
    if (opts.apply) {
      db.exec('PRAGMA busy_timeout = 5000;');
    }

    const dbRows = db
      .query<ExistingApplicationRow, []>(
        'SELECT id, applied_date AS appliedDate, company, role, status FROM applications ORDER BY id ASC',
      )
      .all();

    const plan = reconcileWithDatabase(events, dbRows);

    if (opts.apply && (plan.updates.length > 0 || plan.inserts.length > 0)) {
      const nowIso = new Date().toISOString();
      const tx = db.transaction(() => {
        const updateApp = db.query(
          'UPDATE applications SET status = ?, updated_at = ? WHERE id = ?',
        );
        const insertEvent = db.query(
          "INSERT INTO status_events (application_id, event_date, from_status, to_status, source, note, created_at) VALUES (?, ?, ?, ?, 'email-sync', ?, ?)",
        );
        const insertApp = db.query(
          "INSERT INTO applications (job_id, applied_date, company, role, score_label, status, via, url, notes, pdf_status, report_ref, created_at, updated_at) VALUES (NULL, ?, ?, ?, '—', ?, ?, '', ?, '—', '—', ?, ?)",
        );

        for (const u of plan.updates) {
          updateApp.run(u.toStatus, nowIso, u.existingId);
          insertEvent.run(
            u.existingId,
            u.eventDate,
            u.fromStatus,
            u.toStatus,
            `${u.sources.join('+')}: ${u.subject}`.slice(0, 240),
            nowIso,
          );
        }

        for (const ins of plan.inserts) {
          const note = `Auto-synced from ${ins.sources.join('+')}: ${ins.subject}`.slice(0, 300);
          const result = insertApp.run(
            ins.date,
            ins.company,
            ins.role,
            ins.status,
            ins.via,
            note,
            nowIso,
            nowIso,
          );
          const newId = Number(result.lastInsertRowid);
          insertEvent.run(newId, ins.date, '-', ins.status, ins.subject.slice(0, 240), nowIso);
        }
      });
      tx();
    }

    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            mode: opts.apply ? 'apply' : 'dry-run',
            dbPath: opts.dbPath,
            scannedMessages: filteredRaw.length,
            classifiedEvents: events.length,
            alreadyTracked: plan.alreadyTracked,
            updates: plan.updates,
            inserts: plan.inserts,
          },
          null,
          2,
        ),
      );
      return;
    }

    console.log(`=== Email Application Sync (${opts.apply ? 'APPLIED' : 'DRY RUN'}) ===`);
    console.log(`DB: ${opts.dbPath}`);
    console.log(
      `Scanned: ${filteredRaw.length} raw message(s) -> ${events.length} job event(s) (${plan.alreadyTracked} already tracked)`,
    );

    console.log(`\nPROPOSED STATUS UPDATES (${plan.updates.length}):`);
    if (plan.updates.length === 0) {
      console.log('  (none)');
    } else {
      for (const u of plan.updates) {
        console.log(
          `  #${u.existingId} | ${u.company} — ${u.role} | ${u.fromStatus} -> ${u.toStatus} | ${u.eventDate} [${u.sources.join('+')}] (${u.subject})`,
        );
      }
    }

    console.log(`\nPROPOSED NEW APPLICATIONS (${plan.inserts.length}):`);
    if (plan.inserts.length === 0) {
      console.log('  (none)');
    } else {
      for (const ins of plan.inserts) {
        console.log(
          `  ${ins.date} | ${ins.company} — ${ins.role} | ${ins.status} | via ${ins.via} [${ins.sources.join('+')}] (${ins.subject})`,
        );
      }
    }
  } finally {
    db.close();
  }
}

void main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
