import { createHash } from 'node:crypto';
import type { NormalizedUrl } from './types.ts';

const SEEK_RE = /^https?:\/\/(?:sg\.jobstreet\.com|www\.seek\.com\.au|au\.seek\.com)\/job\/(\d+)/i;
const WFA_RE = /workforceaustralia\.gov\.au\/individuals\/jobs\/details\/(\d+)/i;
const LI_RE = /linkedin\.com\/jobs\/view\/(?:[^/?#]*-)?(\d+)/i;
const LI_HOST_RE = /linkedin\.com/i;
const WFA_HOST_RE = /workforceaustralia\.gov\.au/i;
const GH_HOST_RE = /greenhouse\.io/i;
const BRACKETS_RE = /\[[^\]]+\]/g;
const NON_ALNUM_RE = /[^a-z0-9]+/g;
const UNDISCLOSED_RE = /undisclosed|private advertiser/i;

export function validateHttpUrl(rawUrl: string): URL {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) {
    throw new Error('Job URL is required.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid URL: ${trimmed}`);
  }
  const protocol = parsed.protocol.toLowerCase();
  if ((protocol !== 'http:' && protocol !== 'https:') || !parsed.hostname) {
    throw new Error(`URL must use http or https: ${trimmed}`);
  }
  return parsed;
}

export function normalizeSeekUrl(rawUrl: string): NormalizedUrl {
  const cleaned = (rawUrl ?? '').trim();
  const seekMatch = SEEK_RE.exec(cleaned);
  if (seekMatch) {
    const seekId = seekMatch[1];
    const label = cleaned.includes('au.seek.com') ? 'SEEK Grads' : 'SEEK';
    return {
      url: `https://www.seek.com.au/job/${seekId}`,
      portal: 'SEEK',
      label,
      seekId,
    };
  }
  if (WFA_HOST_RE.test(cleaned)) {
    return { url: cleaned, portal: 'Workforce AU', label: 'Workforce AU', seekId: null };
  }
  if (LI_HOST_RE.test(cleaned)) {
    return { url: cleaned, portal: 'LinkedIn', label: 'LinkedIn', seekId: null };
  }
  if (GH_HOST_RE.test(cleaned)) {
    return { url: cleaned, portal: 'ATS', label: 'Greenhouse', seekId: null };
  }
  return { url: cleaned, portal: 'Other', label: 'Portal', seekId: null };
}

export function extractWfaId(url: string | undefined | null): string | null {
  if (!url) return null;
  const m = WFA_RE.exec(url);
  return m ? m[1] : null;
}

export function extractLiId(url: string | undefined | null): string | null {
  if (!url) return null;
  const m = LI_RE.exec(url);
  return m ? m[1] : null;
}

export function makeJobId(
  seekId: string | null | undefined,
  portal: string | undefined,
  url: string,
  company: string,
  role: string,
): string {
  if (seekId) return `seek-${seekId}`;
  const wfaId = extractWfaId(url);
  if (wfaId) return `wfa-${wfaId}`;
  const liId = extractLiId(url);
  if (liId) return `li-${liId}`;
  const slugRaw = (portal ?? 'job').toLowerCase().replace(NON_ALNUM_RE, '');
  const portalSlug = slugRaw || 'job';
  const keyInput = url || `${company ?? ''}::${role ?? ''}`;
  const digest = createHash('sha1').update(keyInput).digest('hex').slice(0, 12);
  return `${portalSlug}-${digest}`;
}

export function normKey(company: string | undefined, role: string | undefined): string {
  const c = (company ?? '').toLowerCase().replace(NON_ALNUM_RE, ' ').trim();
  const rNoBr = (role ?? '').toLowerCase().replace(BRACKETS_RE, '');
  const r = rNoBr.replace(NON_ALNUM_RE, ' ').trim();
  return `${c}::${r}`;
}

export function isUndisclosedCompany(company: string | undefined): boolean {
  return Boolean(company && UNDISCLOSED_RE.test(company));
}

export function stripTrailingSlash(url: string | undefined): string {
  return (url ?? '').replace(/\/+$/, '');
}

export function stripQueryAndTrailingSlash(url: string | undefined): string {
  return (url ?? '').replace(/[?#].*$/, '').replace(/\/+$/, '');
}
