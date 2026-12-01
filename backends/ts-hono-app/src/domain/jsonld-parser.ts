import type { JsonLdLookupResult } from './types.ts';

const LD_SCRIPT = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
const TITLE_TAG = /<title[^>]*>([\s\S]*?)<\/title>/i;
const HTML_TAGS = /<[^>]+>/g;
const WHITESPACE = /[\r\n\t]+|\s+/g;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(WHITESPACE, ' ').trim();
}

function decodeBasicHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function isJobPostingType(typeVal: unknown): boolean {
  if (Array.isArray(typeVal)) {
    return typeVal.some((v) => cleanStr(v).toLowerCase() === 'jobposting');
  }
  return cleanStr(typeVal).toLowerCase() === 'jobposting';
}

function findJobPosting(node: unknown): Record<string, unknown> | null {
  if (!node) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findJobPosting(item);
      if (found) return found;
    }
    return null;
  }
  if (typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    if (isJobPostingType(rec['@type'])) return rec;
    if (Array.isArray(rec['@graph'])) return findJobPosting(rec['@graph']);
  }
  return null;
}

function extractLocation(jobLoc: unknown): string {
  const first = Array.isArray(jobLoc) ? jobLoc[0] : jobLoc;
  if (!first || typeof first !== 'object') return cleanStr(first);
  const map = first as Record<string, unknown>;
  if (map.address && typeof map.address === 'object') {
    const addr = map.address as Record<string, unknown>;
    return [cleanStr(addr.addressLocality), cleanStr(addr.addressRegion)]
      .filter(Boolean)
      .join(', ');
  }
  return cleanStr(map.name);
}

export function parseGenericHtmlJob(html: string): JsonLdLookupResult {
  const sourceHtml = html ?? '';
  LD_SCRIPT.lastIndex = 0;
  for (const m of sourceHtml.matchAll(LD_SCRIPT)) {
    try {
      const parsed = JSON.parse(m[1]);
      const jp = findJobPosting(parsed);
      if (!jp) continue;

      const empObj = jp.employmentType;
      const empType = Array.isArray(empObj) && empObj.length > 0 ? cleanStr(empObj[0]) : cleanStr(empObj);
      const dateRaw = jp.datePosted ? String(jp.datePosted) : '';
      const datePrefix = dateRaw.slice(0, 10);
      const postedDate = ISO_DATE.test(datePrefix) ? datePrefix : '';

      const org = jp.hiringOrganization;
      const company = org && typeof org === 'object' ? cleanStr((org as Record<string, unknown>).name) : cleanStr(org);
      const rawDesc = jp.description ? String(jp.description) : '';
      const strippedDesc = cleanStr(rawDesc.replace(HTML_TAGS, ' '));
      const teaser = strippedDesc.length > 280 ? strippedDesc.slice(0, 280) : strippedDesc;

      return {
        fetched: true,
        source: 'json-ld',
        role: cleanStr(jp.title),
        company,
        location: extractLocation(jp.jobLocation),
        workType: empType,
        postedDate,
        teaser,
        pageTitle: '',
        reason: '',
      };
    } catch {
      // Ignore malformed JSON-LD script blocks
    }
  }

  const tm = TITLE_TAG.exec(sourceHtml);
  if (tm) {
    const pageTitle = cleanStr(decodeBasicHtmlEntities(tm[1]));
    if (pageTitle) {
      return {
        fetched: false,
        source: 'html-title',
        role: '',
        company: '',
        location: '',
        workType: '',
        postedDate: '',
        teaser: '',
        pageTitle,
        reason: 'Structured JobPosting metadata not found; please confirm fields manually.',
      };
    }
  }

  return {
    fetched: false,
    source: null,
    role: '',
    company: '',
    location: '',
    workType: '',
    postedDate: '',
    teaser: '',
    pageTitle: '',
    reason: 'No structured job metadata found; please fill fields manually.',
  };
}
