import type { JobInput, TrackerIndex, TrackerMatch } from './types.ts';
import {
  extractWfaId,
  normalizeSeekUrl,
  normKey,
  stripQueryAndTrailingSlash,
  stripTrailingSlash,
} from './url.ts';

const PENDING_HEADER = /^##\s+Pending\b/i;
const ANY_H2 = /^##\s+/;
const META_PREFIX = /^(?:posted|source|closes):/i;
const BRACKET_SUFFIX = /\[([^\]]+)\]\s*$/;
const CASUAL_VACATION = /Casual\/Vacation/gi;
const POSTED_DATE = /posted:\s*(\d{4}-\d{2}-\d{2})/i;
const CLOSES_DATE = /closes\s+(\d{4}-\d{2}-\d{2})/i;
const HREF_LINK = /\((https?:\/\/[^)]+)\)/;

const WT_CASUAL = /\bcasual\b/i;
const WT_PART_TIME = /\bpart[- ]time\b/i;
const WT_INTERN = /\bintern(?:ship)?\b/i;
const WT_INTERN_META = /\binternship\b/i;
const WT_CONTRACT = /\bcontract\b|\btemp\b|\bftc\b/i;
const WT_FULL_TIME = /\bfull[- ]time\b/i;
const WT_ENTRY = /\bentry level\b/i;

function unescapeMd(str: string): string {
  return str.replace(/\\\|/g, '|').replace(/\\\[/g, '[').replace(/\\\]/g, ']').trim();
}

function splitRowCells(line: string): string[] {
  const parts: string[] = [];
  let cur = '';
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (c === '\\' && i + 1 < line.length && line[i + 1] === '|') {
      cur += '|';
      i += 1;
      continue;
    }
    if (c === '|') {
      parts.push(unescapeMd(cur.trim()));
      cur = '';
    } else {
      cur += c;
    }
  }
  parts.push(unescapeMd(cur.trim()));
  return parts;
}

function extractWorkType(role: string, meta: string): { role: string; workType: string } {
  const m = BRACKET_SUFFIX.exec(role);
  if (m) {
    return {
      role: role.slice(0, m.index).trim(),
      workType: m[1].replace(CASUAL_VACATION, 'Casual'),
    };
  }
  if (WT_CASUAL.test(meta)) return { role, workType: 'Casual' };
  if (WT_PART_TIME.test(meta)) return { role, workType: 'Part time' };
  if (WT_INTERN.test(role) || WT_INTERN_META.test(meta)) return { role, workType: 'Internship' };
  if (WT_CONTRACT.test(meta)) return { role, workType: 'Contract / Temp' };
  if (WT_FULL_TIME.test(meta)) return { role, workType: 'Full time' };
  if (WT_ENTRY.test(meta)) return { role, workType: 'Entry level' };
  return { role, workType: 'Not specified' };
}

export function parsePipelineText(md: string): JobInput[] {
  const entries: JobInput[] = [];
  if (!md) return entries;
  let inPending = false;

  for (const rawLine of md.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (PENDING_HEADER.test(line)) {
      inPending = true;
      continue;
    }
    if (ANY_H2.test(line)) {
      if (inPending) break;
      continue;
    }
    if (!inPending || !line.startsWith('- [ ] ')) continue;

    const payload = line.slice(6).trim();
    const cells = splitRowCells(payload);
    if (cells.length < 3) continue;

    const rawUrl = cells[0];
    const company = cells[1] || 'Unknown';
    const rawRole = cells[2] || 'Role';
    let location = '';
    let meta = '';

    if (cells.length === 4) {
      if (META_PREFIX.test(cells[3])) meta = cells[3];
      else location = cells[3];
    } else if (cells.length >= 5) {
      location = cells[3];
      meta = cells.slice(4).join(' | ');
    }

    const wt = extractWorkType(rawRole, meta);
    const postedM = POSTED_DATE.exec(meta);
    const closesM = CLOSES_DATE.exec(meta);
    const linkInfo = normalizeSeekUrl(rawUrl);

    entries.push({
      rawUrl,
      url: linkInfo.url,
      portal: linkInfo.portal,
      linkLabel: linkInfo.label,
      seekId: linkInfo.seekId,
      company,
      role: wt.role,
      location: location || 'Sydney NSW',
      workType: wt.workType,
      posted: postedM ? postedM[1] : '',
      closes: closesM ? closesM[1] : '',
      rawMeta: meta,
      triageStatus: 'Todo',
    });
  }
  return entries;
}

export function parseTrackerText(md: string): TrackerIndex {
  const byUrl = new Map<string, TrackerMatch>();
  const bySeekId = new Map<string, TrackerMatch>();
  const byWfaId = new Map<string, TrackerMatch>();
  const byCompanyRole = new Map<string, TrackerMatch>();
  if (!md) return { byUrl, bySeekId, byWfaId, byCompanyRole };

  for (const rawLine of md.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('|')) continue;
    const rawCols = line.split('|');
    if (rawCols.length < 9) continue;
    const cols = rawCols.slice(1, -1).map((c) => c.trim());
    if (cols.length < 7) continue;

    const num = Number.parseInt(cols[0], 10);
    if (!Number.isInteger(num) || num <= 0) continue;

    const company = cols[2];
    const role = cols[3];
    const score = cols[4];
    const status = cols[5].replace(/\*\*/g, '').trim();
    const urlCell = cols.length > 9 ? cols[9] : '';
    const hrefM = HREF_LINK.exec(urlCell);
    const url = hrefM ? hrefM[1].trim() : '';

    const rec: TrackerMatch = { num, company, role, score, status, url };
    if (url) {
      byUrl.set(stripTrailingSlash(url), rec);
      byUrl.set(stripQueryAndTrailingSlash(url), rec);
      const norm = normalizeSeekUrl(url);
      if (norm.seekId) bySeekId.set(norm.seekId, rec);
      const wfaId = extractWfaId(url);
      if (wfaId) byWfaId.set(wfaId, rec);
    }
    byCompanyRole.set(normKey(company, role), rec);
  }
  return { byUrl, bySeekId, byWfaId, byCompanyRole };
}
