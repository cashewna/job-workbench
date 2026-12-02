export type MailSource = 'gmail' | 'stalwart';

export type SyncStatus =
  | 'Applied'
  | 'Screening'
  | 'Interview'
  | 'Offer'
  | 'Rejected'
  | 'Withdrawn';

export interface RawEmailMessage {
  source: MailSource;
  id: string;
  date: string;
  from: string;
  subject: string;
  body: string;
}

export interface ClassifiedApplicationEmail {
  source: MailSource;
  sources: MailSource[];
  messageIds: string[];
  date: string;
  company: string;
  role: string;
  status: SyncStatus;
  subject: string;
  from: string;
  via: string;
  snippet: string;
}

export interface ExistingApplicationRow {
  id: number;
  appliedDate: string;
  company: string;
  role: string;
  status: string;
}

export interface ProposedStatusUpdate {
  existingId: number;
  company: string;
  role: string;
  fromStatus: string;
  toStatus: SyncStatus;
  eventDate: string;
  sources: MailSource[];
  subject: string;
  snippet: string;
}

export interface ProposedNewApplication {
  date: string;
  company: string;
  role: string;
  status: SyncStatus;
  via: string;
  sources: MailSource[];
  subject: string;
  snippet: string;
}

export interface ReconciliationPlan {
  updates: ProposedStatusUpdate[];
  inserts: ProposedNewApplication[];
  alreadyTracked: number;
}

const STATUS_RANK: Record<string, number> = {
  evaluated: 0,
  applied: 1,
  withdrawn: 2,
  screening: 3,
  interview: 4,
  'rejected after interview': 5,
  rejected: 5,
  offer: 6,
};

const NOISE_SENDER_RE =
  /jobalerts?-noreply@linkedin\.com|updates-noreply@linkedin\.com|jobalert\.indeed\.com|match\.indeed\.com|aws marketplace|amazon web services|unsw student|transport\.nsw\.gov\.au|github|ente\.io|virgin australia|zip\.co|linux foundation|wang\.market|barrel titor|outside@sender\.example|snug\.com|echo realty|coders for causes/i;

const NOISE_SUBJECT_RE =
  /new activity in jobs you applied|strong applicant|new jobs for|job alert|profile is being discovered|thank you for joining|please verify your email|billing statement|product update:|canceled:|cancelled:|alias test|inbound test|deliver test|forward-to-gmail|recovery codes|new login to|opal card|program leave|transport concession|sa-help/i;

const DOMAIN_COMPANY_ALIASES: Record<string, string> = {
  tafensw: 'TAFE NSW',
  uts: 'UTS',
  apgworkforce: 'APG Workforce',
  ashdownpeople: 'Ashdown People',
  westrecruitment: 'West Recruitment',
  geniusrecruitment: 'Genius Recruitment',
  talentconnect: 'Talent Connect Australia',
  microsoft: 'Microsoft',
};

const OFFER_RE =
  /\b(?:offer of employment|pleased to offer you|formal offer|letter of offer|congratulations on your offer)\b/i;

const INTERVIEW_RE =
  /\b(?:invite you to (?:attend )?(?:an |a )?interview|invitation to interview|invite to interview|schedule (?:an |your )?interview|interview invitation|shortlisted for (?:an )?interview)\b/i;

const SCREENING_RE =
  /\b(?:online assessment|coding challenge|technical assessment|hackerrank|codility|psychometric|video interview|phone screen|screening call)\b/i;

const REJECTED_RE =
  /\b(?:unlikely to progress further|not moving forward|move forward with other applicants|other candidates|not been successful|unsuccessful in this instance|application outcome|regret to (?:advise|inform)|decided not to progress|will not be progressing|not selected for|position has been filled)\b/i;

const WITHDRAWN_RE = /\b(?:withdrawn your application|application withdrawn)\b/i;

const APPLIED_RE =
  /\b(?:your application was successfully submitted|your application was sent|application was submitted|thank you for applying|thank you for your application|application (?:has been )?received|we received your application|we have received your (?:complete )?application|reviewing application|has viewed your application|submitted to)\b/i;

/** Strips HTML tags/entities and collapses whitespace for plain-text matching. */
export function normalizePlainText(raw: string): string {
  return raw
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\u200b|\ufeff/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanEntity(raw: string): string {
  return raw
    .replace(/[\s\-–—|:]+$/g, '')
    .replace(/^[\s\-–—|:]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function senderDisplayName(from: string): string {
  const angle = from.indexOf('<');
  const name = (angle > 0 ? from.slice(0, angle) : from.split('@')[0] || '')
    .replace(/^["']|["']$/g, '')
    .trim();
  return name;
}

function senderDomainCompany(from: string): string {
  const m = from.match(/@([a-z0-9.-]+)/i);
  if (!m) return '';
  const parts = m[1]!.toLowerCase().split('.');
  const ignore = new Set(['com', 'au', 'edu', 'gov', 'nsw', 'co', 'io', 'org', 'net', 'mail', 'careers', 'jobs', 'recruit', 'recruiting', 'apac', 'pageuppeople', 'myworkday', 'greenhouse', 'lever']);
  const meaningful = parts.filter((p) => !ignore.has(p));
  if (meaningful.length === 0) return '';
  const root = meaningful[0]!;
  return DOMAIN_COMPANY_ALIASES[root] || (root.toUpperCase() === root ? root : root.charAt(0).toUpperCase() + root.slice(1));
}

function inferVia(from: string, subject: string): string {
  if (/seek\.com\.au/i.test(from) || /seek/i.test(subject)) return 'SEEK';
  if (/linkedin\.com/i.test(from)) return 'LinkedIn';
  if (/indeed\.com/i.test(from)) return 'Indeed';
  if (/workforceaustralia|workforce\.gov/i.test(from)) return 'Workforce AU';
  return 'Direct / ATS';
}

function extractCompanyAndRole(
  from: string,
  subject: string,
  text: string,
): { company: string; role: string } {
  let company = '';
  let role = '';

  // 1. SEEK templates
  const seekSubmitted = text.match(/application for (.+?) was successfully submitted to ([A-Z0-9][^\n.!?]+?)(?:\s+%%|\s*$|\s+seek)/i);
  if (seekSubmitted) {
    role = cleanEntity(seekSubmitted[1]!);
    company = cleanEntity(seekSubmitted[2]!);
  }

  if (!company) {
    const seekUpdateSubj = subject.match(/Application update for (.+?) at (.+)/i);
    if (seekUpdateSubj) {
      role = cleanEntity(seekUpdateSubj[1]!);
      company = cleanEntity(seekUpdateSubj[2]!);
    }
  }

  if (!company) {
    const seekViewedSubj = subject.match(/(.+?) has viewed your application for (.+)/i);
    if (seekViewedSubj) {
      company = cleanEntity(seekViewedSubj[1]!);
      role = cleanEntity(seekViewedSubj[2]!);
    }
  }

  // 2. ATS / direct body patterns (bounded within one sentence to avoid cross-sentence capture)
  if (!role || !company) {
    const bodyWith = text.match(/position of ([^.!?\n]{2,100}?) with ([^.!?\n]{2,80}?)(?:\.|,|!|\s+Your application|\s+The panel|\s+We)/i);
    if (bodyWith) {
      role ||= cleanEntity(bodyWith[1]!);
      company ||= cleanEntity(bodyWith[2]!);
    }
  }

  if (!role || !company) {
    const roleWithin = text.match(/application for the ([^.!?\n]{2,100}?) role within ([^.!?\n]{2,80})/i);
    if (roleWithin) {
      role ||= cleanEntity(roleWithin[1]!);
      company ||= cleanEntity(roleWithin[2]!);
    }
  }

  if (!role) {
    const roleInPos =
      text.match(/applying to the ([^.!?\n]{2,100}?) position at ([^.!?\n]{2,60}?)(?:!|\.|,|$)/i) ||
      text.match(/apply(?:ing)? (?:in )?to the ([^.!?\n]{2,100}?) position/i) ||
      text.match(/application for (?:the\s+position\s+of\s+|the\s+)?([^.!?\n]{2,100}?)(?:\s+role\s+on\s+seek\b|\s+on\s+seek\b|\s+and\s+are\s+assessing\b|\s+role\b|\s+position\b|\s+with us\b|\s+has been\b|\.|!|$)/i) ||
      text.match(/(?:received|submitted) (?:your )?application for (?:the\s+position\s+of\s+|the\s+)?([^.!?\n]{2,100}?)(?:\s+role\b|\.|!|\s+within|\s+with|\s+at|$)/i);
    if (roleInPos) {
      role = cleanEntity(roleInPos[1]!);
      if (roleInPos[2] && !company) company = cleanEntity(roleInPos[2]!);
    }
  }

  // 3. Subject fallbacks
  if (!company && /tafe nsw/i.test(subject + ' ' + from)) {
    company = 'TAFE NSW';
    const tafeRole =
      subject.match(/Invite to Interview\s*[–-]\s*(.+)/i) ||
      subject.match(/^(.+?)\s*-\s*\d{4,}\s*-\s*Interview Invitation/i);
    if (tafeRole) role ||= cleanEntity(tafeRole[1]!);
  }

  if (!company) {
    const thankFrom = subject.match(/Thank You (?:from|for applying to) ([^!|]+)/i);
    if (thankFrom) company = cleanEntity(thankFrom[1]!);
    const barCompany = subject.match(/Thank you for your application\s*\|\s*(.+)/i);
    if (!company && barCompany) company = cleanEntity(barCompany[1]!);
  }

  if (!company && /customerservice\.nsw\.gov\.au/i.test(from)) {
    company = 'NSW Department of Customer Service';
    const dcsRole = subject.match(/Reviewing application:\s*(.+?)(?:\s*\(req\d+\)|\s+Digital & ICT|$)/i);
    if (dcsRole) role ||= cleanEntity(dcsRole[1]!);
  }

  if (!company && /experis\.com\.au/i.test(from)) {
    company = 'Experis';
    const expRole = subject.match(/Application for (.+?) with Experis/i);
    if (expRole) role ||= cleanEntity(expRole[1]!);
  }

  if (!company) {
    const name = senderDisplayName(from);
    if (
      name &&
      !name.includes('@') &&
      !/noreply|no-reply|admin|careers|recruitment|talent|people|applications|madalin|clinton|dean/i.test(name)
    ) {
      company = cleanEntity(name.replace(/\b(?:Careers|Recruiting|Recruitment|Applications)\b/gi, ''));
    }
  }

  if (!company) {
    company = senderDomainCompany(from) || 'Unknown Company';
  }

  if (!role) {
    const subjRole = subject.match(/Application Outcome\s*-\s*(.+)/i);
    role = subjRole ? cleanEntity(subjRole[1]!) : cleanEntity(subject);
  }

  return { company, role };
}

/** Classifies a raw email into a job-application pipeline event, or null if noise. */
export function classifyEmail(raw: RawEmailMessage): ClassifiedApplicationEmail | null {
  const from = raw.from.replace(/\s+/g, ' ').trim();
  const subject = raw.subject.replace(/\s+/g, ' ').trim();

  if (NOISE_SENDER_RE.test(from) || NOISE_SUBJECT_RE.test(subject)) {
    return null;
  }

  const bodyText = normalizePlainText(raw.body);
  if (/\brental application\b/i.test(bodyText)) {
    return null;
  }

  // Strip conditional ATS status explanations (e.g. Microsoft iCIMS "If you see the job moved to an Archived state...")
  const textForOutcome = normalizePlainText(`${subject} ${bodyText}`).replace(
    /if you see the job moved to an archived state[\s\S]{0,240}?not selected for the role\.?/gi,
    ' ',
  );
  let status: SyncStatus | null = null;

  if (OFFER_RE.test(textForOutcome)) status = 'Offer';
  else if (INTERVIEW_RE.test(textForOutcome)) status = 'Interview';
  else if (SCREENING_RE.test(textForOutcome)) status = 'Screening';
  else if (REJECTED_RE.test(textForOutcome)) status = 'Rejected';
  else if (WITHDRAWN_RE.test(textForOutcome)) status = 'Withdrawn';
  else if (APPLIED_RE.test(textForOutcome)) status = 'Applied';

  if (!status) return null;

  const { company, role } = extractCompanyAndRole(from, subject, bodyText);
  const snippet = bodyText.slice(0, 180);

  return {
    source: raw.source,
    sources: [raw.source],
    messageIds: [raw.id],
    date: raw.date.slice(0, 10),
    company,
    role,
    status,
    subject,
    from,
    via: inferVia(from, subject),
    snippet,
  };
}

function normKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/\b(?:pty|ltd|australia|inc|limited|group|institute|college)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function companiesMatch(a: string, b: string): boolean {
  const na = normKey(a);
  const nb = normKey(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 3 && nb.length >= 3 && (na.includes(nb) || nb.includes(na))) return true;
  const ca = na.replace(/\s+/g, '');
  const cb = nb.replace(/\s+/g, '');
  if (ca.length >= 5 && cb.length >= 5 && (ca === cb || ca.includes(cb) || cb.includes(ca))) {
    return true;
  }
  return false;
}

const GENERIC_ROLE_RE = /^(?:thank you for (?:applying|your application)|application (?:received|update|outcome))/i;

function rolesRoughlyMatch(a: string, b: string): boolean {
  const na = normKey(a);
  const nb = normKey(b);
  if (!na || !nb) return true;
  if (GENERIC_ROLE_RE.test(a.trim()) || GENERIC_ROLE_RE.test(b.trim())) return true;
  if (na.includes(nb) || nb.includes(na)) return true;
  const ta = new Set(na.split(' ').filter((w) => w.length > 2));
  const tb = new Set(nb.split(' ').filter((w) => w.length > 2));
  let overlap = 0;
  for (const w of ta) if (tb.has(w)) overlap++;
  return overlap >= 2;
}

/** Merges identical events seen in both Stalwart and Gmail into one event. */
export function deduplicateEvents(
  events: readonly ClassifiedApplicationEmail[],
): ClassifiedApplicationEmail[] {
  const out: ClassifiedApplicationEmail[] = [];

  for (const ev of events) {
    const match = out.find(
      (existing) =>
        existing.status === ev.status &&
        companiesMatch(existing.company, ev.company) &&
        Math.abs(Date.parse(existing.date) - Date.parse(ev.date)) <= 3 * 86400 * 1000 &&
        rolesRoughlyMatch(existing.role, ev.role),
    );
    if (match) {
      for (const s of ev.sources) {
        if (!match.sources.includes(s)) match.sources.push(s);
      }
      match.messageIds.push(...ev.messageIds);
    } else {
      out.push({ ...ev, sources: [...ev.sources], messageIds: [...ev.messageIds] });
    }
  }

  return out;
}

/** Reconciles deduplicated email events against existing SQLite applications rows without downgrading outcomes. */
export function reconcileWithDatabase(
  events: readonly ClassifiedApplicationEmail[],
  dbRows: readonly ExistingApplicationRow[],
): ReconciliationPlan {
  const updates: ProposedStatusUpdate[] = [];
  const inserts: ProposedNewApplication[] = [];
  let alreadyTracked = 0;

  const workingRows = dbRows.map((r) => ({ ...r }));

  // Process Applied confirmations before outcomes so same-batch rejection upgrades the newly matched row
  const ordered = [...events].sort((a, b) => {
    const ra = STATUS_RANK[a.status.toLowerCase()] ?? 1;
    const rb = STATUS_RANK[b.status.toLowerCase()] ?? 1;
    if (ra !== rb) return ra - rb;
    return a.date.localeCompare(b.date);
  });

  for (const ev of ordered) {
    const existing = workingRows.find(
      (r) => companiesMatch(r.company, ev.company) && rolesRoughlyMatch(r.role, ev.role),
    );

    if (existing) {
      const curRank = STATUS_RANK[existing.status.toLowerCase()] ?? 1;
      const nextRank = STATUS_RANK[ev.status.toLowerCase()] ?? 1;

      if (nextRank > curRank) {
        const pendingUpdate = updates.find((u) => u.existingId === existing.id);
        if (pendingUpdate) {
          pendingUpdate.toStatus = ev.status;
          pendingUpdate.eventDate = ev.date;
          pendingUpdate.subject = ev.subject;
          pendingUpdate.snippet = ev.snippet;
          for (const s of ev.sources) {
            if (!pendingUpdate.sources.includes(s)) pendingUpdate.sources.push(s);
          }
        } else {
          updates.push({
            existingId: existing.id,
            company: existing.company,
            role: existing.role,
            fromStatus: existing.status,
            toStatus: ev.status,
            eventDate: ev.date,
            sources: [...ev.sources],
            subject: ev.subject,
            snippet: ev.snippet,
          });
        }
        existing.status = ev.status;
      } else {
        alreadyTracked++;
      }
    } else {
      const pendingInsert = inserts.find(
        (ins) => companiesMatch(ins.company, ev.company) && rolesRoughlyMatch(ins.role, ev.role),
      );
      if (pendingInsert) {
        const curRank = STATUS_RANK[pendingInsert.status.toLowerCase()] ?? 1;
        const nextRank = STATUS_RANK[ev.status.toLowerCase()] ?? 1;
        if (nextRank > curRank) {
          pendingInsert.status = ev.status;
          pendingInsert.subject = ev.subject;
          pendingInsert.snippet = ev.snippet;
        }
        for (const s of ev.sources) {
          if (!pendingInsert.sources.includes(s)) pendingInsert.sources.push(s);
        }
      } else {
        inserts.push({
          date: ev.date,
          company: ev.company,
          role: ev.role,
          status: ev.status,
          via: ev.via,
          sources: [...ev.sources],
          subject: ev.subject,
          snippet: ev.snippet,
        });
      }
    }
  }

  return { updates, inserts, alreadyTracked };
}
