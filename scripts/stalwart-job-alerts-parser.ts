import {
  extractLiId,
  extractWfaId,
  normalizeSeekUrl,
} from '../backends/ts-hono-app/src/domain/url.ts';

export interface AlertEmailInput {
  id: string;
  date: string;
  from: string;
  subject: string;
  body: string;
}

export interface ExtractedAlertJobLink {
  portal: string;
  externalId: string | null;
  canonicalUrl: string;
  rawUrl: string;
  emailId: string;
  emailDate: string;
  emailSubject: string;
}

const ALERT_SENDER_RE =
  /(?:jobmail@s\.seek\.com\.au|noreply@s\.seek\.com\.au|jobalerts-noreply@linkedin\.com|alert@indeed\.com|noreply@workforceaustralia\.gov\.au|firstjobby\.com|aijobsaustralia\.com\.au|gradconnection\.com|prosple\.com)/i;

const ALERT_SUBJECT_RE =
  /(?:\bnew jobs?\b|\bjob alert\b|\bmatching vacanc(?:y|ies)\b|\bstill accepting applications\b|\bstrong applicant\b|\bnew .* roles?\b)/i;

const REJECT_SUBJECT_RE =
  /(?:\bwhat could you be earning\b|\bunlock a way to stand out\b|\bsearch for a higher salary\b|\bcompare your salary\b|\byour profile is being discovered\b|\bnew activity in jobs you applied for\b|\bpassword reset\b|\bverify your email\b|\bprice update\b|\bupdates to r2 pricing\b)/i;

const REJECT_SENDER_RE =
  /(?:noreply@email\.seek\.com\.au|SEEK Profile|SEEK Applications|no-reply@marketplace\.aws|cloudflare\.com|info\.ente\.com)/i;

const URL_TOKEN_RE = /https?:\/\/[^\s"'<>[\]()]+/gi;
const TRAILING_PUNCT_RE = /[.,;:!?]+$/;

const SEEK_JOB_RE = /^https?:\/\/(?:www\.seek\.com\.au|au\.seek\.com|sg\.jobstreet\.com)\/job\/(\d+)/i;
const LI_JOB_RE = /^https?:\/\/(?:[a-z0-9-]+\.)?linkedin\.com\/jobs\/view\/(?:[^/?#]*-)?(\d+)/i;
const WFA_JOB_RE = /^https?:\/\/(?:[a-z0-9-]+\.)?workforceaustralia\.gov\.au\/individuals\/jobs\/details\/(\d+)/i;
const FIRSTJOBBY_JOB_RE = /^https?:\/\/(?:[a-z0-9-]+\.)?firstjobby\.com\/companies\/[^/]+\/[^/?#]+/i;
const AIJOBS_JOB_RE = /^https?:\/\/(?:[a-z0-9-]+\.)?aijobsaustralia\.com\.au\/jobs\/[a-z0-9-]+/i;

export function isJobAlertEmail(msg: Pick<AlertEmailInput, 'from' | 'subject'>): boolean {
  const from = (msg.from ?? '').trim();
  const subject = (msg.subject ?? '').trim();
  if (!from && !subject) return false;
  if (REJECT_SUBJECT_RE.test(subject)) return false;
  if (REJECT_SENDER_RE.test(from)) return false;
  return ALERT_SENDER_RE.test(from) || ALERT_SUBJECT_RE.test(subject);
}

function cleanExternalJobUrl(rawToken: string): {
  portal: string;
  externalId: string | null;
  canonicalUrl: string;
} | null {
  const cleaned = rawToken.trim().replace(TRAILING_PUNCT_RE, '');
  if (!cleaned) return null;

  if (SEEK_JOB_RE.test(cleaned)) {
    const norm = normalizeSeekUrl(cleaned);
    return {
      portal: norm.portal,
      externalId: norm.seekId,
      canonicalUrl: norm.url,
    };
  }

  if (LI_JOB_RE.test(cleaned)) {
    const u = new URL(cleaned);
    return {
      portal: 'LinkedIn',
      externalId: extractLiId(cleaned),
      canonicalUrl: `${u.origin}${u.pathname}`,
    };
  }

  if (WFA_JOB_RE.test(cleaned)) {
    const u = new URL(cleaned);
    return {
      portal: 'Workforce AU',
      externalId: extractWfaId(cleaned),
      canonicalUrl: `${u.origin}${u.pathname}`,
    };
  }

  if (FIRSTJOBBY_JOB_RE.test(cleaned)) {
    const u = new URL(cleaned);
    return {
      portal: 'FirstJobby',
      externalId: null,
      canonicalUrl: `${u.origin}${u.pathname}`,
    };
  }

  if (AIJOBS_JOB_RE.test(cleaned)) {
    const u = new URL(cleaned);
    return {
      portal: 'AIJobsAU',
      externalId: null,
      canonicalUrl: `${u.origin}${u.pathname}`,
    };
  }

  return null;
}

export function extractJobLinksFromEmail(email: AlertEmailInput): ExtractedAlertJobLink[] {
  const out: ExtractedAlertJobLink[] = [];
  const seen = new Set<string>();
  const matches = (email.body ?? '').match(URL_TOKEN_RE) ?? [];

  for (const token of matches) {
    const parsed = cleanExternalJobUrl(token);
    if (!parsed) continue;
    const dedupKey = parsed.externalId
      ? `${parsed.portal}:${parsed.externalId}`
      : parsed.canonicalUrl;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push({
      portal: parsed.portal,
      externalId: parsed.externalId,
      canonicalUrl: parsed.canonicalUrl,
      rawUrl: token.trim().replace(TRAILING_PUNCT_RE, ''),
      emailId: email.id,
      emailDate: email.date,
      emailSubject: email.subject,
    });
  }

  return out;
}

export function extractJobLinksFromEmails(emails: readonly AlertEmailInput[]): ExtractedAlertJobLink[] {
  const out: ExtractedAlertJobLink[] = [];
  const seen = new Set<string>();

  for (const email of emails) {
    for (const link of extractJobLinksFromEmail(email)) {
      const dedupKey = link.externalId
        ? `${link.portal}:${link.externalId}`
        : link.canonicalUrl;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      out.push(link);
    }
  }

  return out;
}
