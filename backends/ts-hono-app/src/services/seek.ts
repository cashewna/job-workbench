import {
  normalizeSeekUrl,
  parseGenericHtmlJob,
  parseSeekApiItem,
} from '../domain/index.ts';

export interface LookupResponsePayload {
  fetched: boolean;
  source: string | null;
  reason: string | null;
  canonicalUrl: string;
  portal: string;
  externalId: string | null;
  role: string;
  company: string;
  location: string;
  workType: string;
  postedDate: string;
  salaryLabel: string;
  teaser: string;
  bulletPoints: string[];
  classification: string;
  subclassification: string;
  workArrangement: string;
  pageTitle: string;
}

export async function lookupJobMetadata(rawUrl: string, seekBaseUrl: string): Promise<LookupResponsePayload> {
  const norm = normalizeSeekUrl(rawUrl);
  if (norm.seekId) {
    try {
      const url = `${seekBaseUrl}?siteKey=AU-Main&jobId=${encodeURIComponent(norm.seekId)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
      if (!res.ok) {
        return emptyLookup(norm.url, norm.portal, norm.seekId, `Upstream SEEK API returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as { data?: Array<Record<string, unknown>> };
      const item = Array.isArray(data.data) ? data.data[0] : undefined;
      if (!item) {
        return emptyLookup(norm.url, norm.portal, norm.seekId, 'No SEEK listing found for jobId');
      }
      const mapped = parseSeekApiItem(item, norm.seekId);
      return {
        fetched: true,
        source: 'seek-v5-api',
        reason: null,
        canonicalUrl: norm.url,
        portal: norm.portal,
        externalId: norm.seekId,
        role: mapped.role,
        company: mapped.company,
        location: mapped.location,
        workType: mapped.workType,
        postedDate: mapped.postedDate,
        salaryLabel: mapped.salaryLabel,
        teaser: mapped.teaser,
        bulletPoints: mapped.bulletPoints,
        classification: mapped.classification,
        subclassification: mapped.subclassification,
        workArrangement: mapped.workArrangement,
        pageTitle: '',
      };
    } catch (err) {
      return emptyLookup(norm.url, norm.portal, norm.seekId, `SEEK lookup failed: ${(err as Error).message}`);
    }
  }

  try {
    const res = await fetch(norm.url, {
      headers: { accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      return emptyLookup(norm.url, norm.portal, null, `Page fetch returned HTTP ${res.status}`);
    }
    const html = await res.text();
    const parsed = parseGenericHtmlJob(html);
    return {
      fetched: parsed.fetched,
      source: parsed.source,
      reason: parsed.reason || null,
      canonicalUrl: norm.url,
      portal: norm.portal,
      externalId: null,
      role: parsed.role,
      company: parsed.company,
      location: parsed.location,
      workType: parsed.workType,
      postedDate: parsed.postedDate,
      salaryLabel: '',
      teaser: parsed.teaser,
      bulletPoints: [],
      classification: '',
      subclassification: '',
      workArrangement: '',
      pageTitle: parsed.pageTitle,
    };
  } catch (err) {
    return emptyLookup(norm.url, norm.portal, null, `Page lookup failed: ${(err as Error).message}`);
  }
}

export async function fetchSeekSearchItems(seekBaseUrl: string, sinceDays: number): Promise<Array<Record<string, unknown>>> {
  const url = `${seekBaseUrl}?siteKey=AU-Main&where=Sydney+NSW&daterange=${sinceDays}&page=1&pageSize=22`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) {
    throw new Error(`SEEK search returned HTTP ${res.status}`);
  }
  const body = (await res.json()) as { data?: Array<Record<string, unknown>> };
  return Array.isArray(body.data) ? body.data : [];
}

function emptyLookup(
  canonicalUrl: string,
  portal: string,
  externalId: string | null,
  reason: string,
): LookupResponsePayload {
  return {
    fetched: false,
    source: null,
    reason,
    canonicalUrl,
    portal,
    externalId,
    role: '',
    company: '',
    location: '',
    workType: '',
    postedDate: '',
    salaryLabel: '',
    teaser: '',
    bulletPoints: [],
    classification: '',
    subclassification: '',
    workArrangement: '',
    pageTitle: '',
  };
}
