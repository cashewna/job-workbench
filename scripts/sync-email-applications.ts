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
  gmailEnvPath: string;
  stalwartEnvPath: string;
  json: boolean;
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
  let gmail = true;
  let stalwart = true;
  let since = '';
  let dbPath =
    process.env.WORKBENCH_DB_PATH?.trim() ||
    expandHome('~/.local/share/job-workbench/workbench.db');
  let gmailEnvPath = expandHome('~/.config/job-workbench/personal/gmail.env');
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
    } else if (arg === '--gmail-env' && argv[i + 1]) {
      gmailEnvPath = expandHome(argv[++i]!);
    } else if (arg === '--stalwart-env' && argv[i + 1]) {
      stalwartEnvPath = expandHome(argv[++i]!);
    } else if (arg === '--json') {
      json = true;
    }
  }

  return { apply, gmail, stalwart, since, dbPath, gmailEnvPath, stalwartEnvPath, json };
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

const GMAIL_QUERIES: readonly { tag: string; q: string }[] = [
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

const GMAIL_IMAP_PY = String.raw`
import email
from email.header import decode_header
import html
import imaplib
import json
import os
import re
import sys

def decode_hdr(val):
    if not val:
        return ""
    parts = []
    for chunk, enc in decode_header(val):
        if isinstance(chunk, bytes):
            parts.append(chunk.decode(enc or "utf-8", errors="replace"))
        else:
            parts.append(chunk)
    return re.sub(r"[\r\n]+\s*", " ", "".join(parts)).strip()

def strip_html(raw):
    text = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", raw)
    text = re.sub(r"(?i)<br\s*/?>", "\n", text)
    text = re.sub(r"(?i)</(p|div|li|tr|h[1-6])>", "\n", text)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()

def extract_body(msg):
    plain_parts = []
    html_parts = []
    if msg.is_multipart():
        for part in msg.walk():
            if part.get_content_maintype() == "multipart":
                continue
            disp = str(part.get("Content-Disposition") or "").lower()
            if "attachment" in disp:
                continue
            ctype = part.get_content_type()
            payload = part.get_payload(decode=True)
            if payload is None:
                continue
            charset = part.get_content_charset() or "utf-8"
            decoded = payload.decode(charset, errors="replace")
            if ctype == "text/plain":
                plain_parts.append(decoded)
            elif ctype == "text/html":
                html_parts.append(decoded)
    else:
        payload = msg.get_payload(decode=True)
        if payload is not None:
            charset = msg.get_content_charset() or "utf-8"
            decoded = payload.decode(charset, errors="replace")
            if msg.get_content_type() == "text/html":
                html_parts.append(decoded)
            else:
                plain_parts.append(decoded)
    if plain_parts:
        return "\n".join(p.strip() for p in plain_parts if p.strip()).strip()
    if html_parts:
        return strip_html("\n".join(html_parts))
    return ""

user = os.environ.get("GMAIL_USER", "").strip()
pw = re.sub(r"\s+", "", os.environ.get("GMAIL_APP_PASSWORD", ""))
since = os.environ.get("GMAIL_SINCE", "").strip()
queries = json.loads(os.environ.get("GMAIL_QUERIES_JSON", "[]"))

if not user or not pw:
    sys.stderr.write("Missing GMAIL_USER or GMAIL_APP_PASSWORD in gmail.env\n")
    sys.exit(2)

conn = None
try:
    conn = imaplib.IMAP4_SSL("imap.gmail.com", 993)
    conn.login(user, pw)
except imaplib.IMAP4.error as exc:
    msg = exc.args[0].decode("utf-8", errors="replace") if exc.args and isinstance(exc.args[0], bytes) else str(exc)
    sys.stderr.write(
        f"Gmail IMAP login failed ({msg}). Verify GMAIL_USER and that GMAIL_APP_PASSWORD in gmail.env is a 16-letter Google App Password from https://myaccount.google.com/apppasswords with IMAP enabled in Gmail settings.\n"
    )
    sys.exit(2)

try:
    typ, _ = conn.select('"[Gmail]/All Mail"', readonly=True)
    if typ != "OK":
        typ, _ = conn.select("INBOX", readonly=True)
    if typ != "OK":
        sys.stderr.write("Gmail IMAP could not select [Gmail]/All Mail or INBOX.\n")
        sys.exit(2)

    uid_set = set()
    since_clause = f" after:{since.replace('-', '/')}" if re.match(r"^\d{4}-\d{2}-\d{2}$", since) else ""
    for raw_q in queries:
        full_q = f"{raw_q}{since_clause}"
        escaped = full_q.replace("\\", "\\\\").replace('"', '\\"')
        quoted = f'"{escaped}"'
        typ, data = conn.uid("search", None, "X-GM-RAW", quoted)
        if typ == "OK" and data and data[0]:
            for uid in data[0].split():
                uid_set.add(uid.decode("ascii", errors="ignore"))

    sorted_uids = sorted(
        (u for u in uid_set if u.isdigit()),
        key=lambda x: int(x),
        reverse=True,
    )[:120]

    results = []
    for uid in sorted_uids:
        typ, msg_data = conn.uid("fetch", uid, "(RFC822)")
        if typ != "OK" or not msg_data:
            continue
        raw_bytes = None
        for item in msg_data:
            if isinstance(item, tuple) and len(item) >= 2 and isinstance(item[1], (bytes, bytearray)):
                raw_bytes = item[1]
                break
        if not raw_bytes:
            continue
        parsed = email.message_from_bytes(raw_bytes)
        results.append({
            "source": "gmail",
            "id": f"gmail:imap:{uid}",
            "date": decode_hdr(parsed.get("Date")),
            "from": decode_hdr(parsed.get("From")),
            "subject": decode_hdr(parsed.get("Subject")),
            "body": extract_body(parsed),
        })

    sys.stdout.write(json.dumps(results))
finally:
    if conn is not None:
        try:
            conn.logout()
        except Exception:
            pass
`;

function fetchGmailImapMessages(envPath: string, since: string): RawEmailMessage[] {
  const cfg = parseEnvFile(envPath);
  const user = (cfg.GMAIL_USER || '').trim();
  const appPassword = (cfg.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  if (!user || !appPassword) {
    throw new Error(`Missing GMAIL_USER or GMAIL_APP_PASSWORD in ${envPath}`);
  }

  const proc = Bun.spawnSync(['python3', '-c', GMAIL_IMAP_PY], {
    env: {
      ...process.env,
      GMAIL_USER: user,
      GMAIL_APP_PASSWORD: appPassword,
      GMAIL_SINCE: since,
      GMAIL_QUERIES_JSON: JSON.stringify(GMAIL_QUERIES.map((q) => q.q)),
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });

  if (proc.exitCode !== 0) {
    const errText = new TextDecoder().decode(proc.stderr).trim();
    throw new Error(errText || `Gmail IMAP sync failed with exit code ${proc.exitCode}`);
  }

  const stdout = new TextDecoder().decode(proc.stdout).trim();
  if (!stdout) return [];
  const parsed = JSON.parse(stdout) as Array<{
    source: 'gmail';
    id: string;
    date: string;
    from: string;
    subject: string;
    body: string;
  }>;

  return parsed.map((m) => ({
    source: 'gmail',
    id: m.id,
    date: toIsoDate(m.date || ''),
    from: m.from || '',
    subject: m.subject || '',
    body: m.body || '',
  }));
}

function fetchGmailMessages(gmailEnvPath: string, since: string): RawEmailMessage[] {
  if (existsSync(gmailEnvPath)) {
    return fetchGmailImapMessages(gmailEnvPath, since);
  }

  if (!Bun.which('gmail')) {
    throw new Error(
      `Gmail env file not found: ${gmailEnvPath}. Create it with GMAIL_USER and GMAIL_APP_PASSWORD (16-letter Google App Password).`,
    );
  }

  const all: RawEmailMessage[] = [];
  for (const item of GMAIL_QUERIES) {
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

  const cfg = parseEnvFile(envPath);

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
    rawMessages.push(...fetchGmailMessages(opts.gmailEnvPath, opts.since));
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
      const source = opts.gmail && opts.stalwart ? 'all' : opts.gmail ? 'gmail' : 'stalwart';
      console.log(
        JSON.stringify(
          {
            mode: opts.apply ? 'apply' : 'dry-run',
            source,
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
