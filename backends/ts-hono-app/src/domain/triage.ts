import { scoreFitFromJd } from './fit.ts';
import { scoreLocation } from './location.ts';
import { parsePipelineText, parseTrackerText } from './pipeline-parser.ts';
import { defaultExampleProfile, type CompiledProfile } from './profile.ts';
import type {
  CatalogCounts,
  CatalogJob,
  CatalogResult,
  ClMode,
  JdIntel,
  JdIntelRegistry,
  JobInput,
  JobLink,
  ResumeTrack,
  ScoredJob,
  Sector,
  TrackerIndex,
  TrackerMatch,
} from './types.ts';
import {
  extractLiId,
  extractWfaId,
  isUndisclosedCompany,
  makeJobId,
  normKey,
  stripQueryAndTrailingSlash,
  stripTrailingSlash,
} from './url.ts';

const RETAIL_PRIMARY = /(?:\bteam member\b\s*-|\b(?:retail|sales assistant|sales associate|shop assistant|stylist|merchandising|store seasonal|showroom sales|customer service|retail consultant|retail professional|salesperson|stocktake|nightfill|checkout|cashier|storeperson|barista|crew member)\b)/i;
const RETAIL_EXCLUDE = /\b(it|support|technology deployment|software|developer|engineer|devops|admin|system)\b/i;
const ADMIN_PRIMARY = /\b(receptionist|admin(?:istrator|istration|istrative)?|office coordinator|data entry|secretary|guest services|front desk|team assistant|junior associate.*insurance|client support representative|workplace coordinator)\b/i;
const ADMIN_EXCLUDE = /\b(system administrator|systems administrator|network administrator|hr systems)\b/i;
const RETAIL_SALES_FALLBACK = /\b(retail.*sales|sales.*retail)\b/i;
const NON_TECH_DOMAIN = /\b(accountant|accounting|accounts payable|accounts receivable|bookkeeper|auditor|tax|payroll|clinical|nurse|nursing|medical|dental|doctor|pharmacist|physio|therapist|psychologist|healthcare|health|hospital|patient|pathology|pharmacy|radiolog(?:y|ist|rapher)|allied health|mental health|public health|biomedical|paramedic|midwife|optometrist|dietitian|support worker|social worker|youth worker|community services|nanny|babysitter|baggage handler|valet|aged care|ndis|disability support|childcare|early childhood|teacher|educator|tutor|traffic control|labourer|laborer|carpenter|electrician|plumber|welder|mechanic|forklift|warehouse|picker|packer|driver|delivery|cleaner|cleaning|housekeep(?:er|ing)|chef|cook|kitchen|waiter|waitress|hospitality|bartender|security guard|security officer|construction|scaffold(?:er|ing)?|concreter|painter|landscap(?:er|ing)|gardener|solicitor|lawyer|paralegal|real estate|property manager)\b/i;
const NON_TECH_CLASSIFICATION = /^(Healthcare & Medical|Accounting|Trades & Services|Construction|Hospitality & Tourism|Manufacturing, Transport & Logistics|Community Services & Development|Legal|Real Estate & Property|Sport & Recreation|Farming, Animals & Conservation|Mining, Resources & Energy)$/i;
const TECH_ROLE = /\bi\.t\.|\b(?:it|software|developer|engineer|devops|sre|site reliability|sysadmin|system(?:s)? admin|network|cloud|cyber|security analyst|soc|data (?:analyst|engineer|scientist|analytics)|machine learning|ml|ai|artificial intelligence|full[- ]?stack|front[- ]?end|back[- ]?end|web dev|mobile dev|android|ios|qa|quality assurance|tester|testing|automation|service desk|help ?desk|desktop support|application support|technical support|support analyst|support technician|database|dba|sql|linux|unix|infrastructure|platform|ict|technology|tech|computer|programmer|coding|digital|scrum|agile|product (?:manager|owner|analyst)|business analyst|erp|sap|salesforce|servicenow|sharepoint|power bi|tableau|ux|ui|firmware|embedded|robotics|hardware|telecommunications)\b/i;
const TECH_SUBC = /\b(developers|programmers|engineering - software|help desk|it support|networks|systems administration|security|testing|quality assurance|database|business\/systems analysts|web development|cloud|devops|data warehousing|architects|telecommunications|information & communication technology)\b/i;

const SUPPORT_ROLE = /\b(it support|service desk|help ?desk|desktop support|application support|technical support|support engineer|support analyst|support technician|systems engineer|system administrator|systems administrator|network|cloud support|software tester)\b/i;
const IT_SUPPORT_TRACK_EXCLUDE = /\b(devops|sre|software engineer|software developer|systems engineer)\b/i;
const GRAD_OR_JUNIOR = /\b(graduate|grad\b|junior|intern|internship|trainee|entry[- ]level|associate|pathway)\b/i;
const CASUAL_OR_PT = /\b(casual|part[- ]?time)\b/i;
const ADMIN_AGY_TRIGGER = /\b(council|alstom|intern|product)\b/i;
const FRESH_SOURCE = /source:\s*(?:Workforce Australia|LinkedIn|SEEK Graduates)/i;

const CLEAN_TIMING_SOURCE = /^source:\s*[^;]+;\s*/i;
const CLEAN_TIMING_WORKTYPE = /^(?:full[- ]?time|part[- ]?time|casual|internship|entry level|contract|temp)(?:\s*\([^)]+\))?\s*,?\s*/i;
const EXC_SALARY = /^\$Exc$/i;
const TYPO_102K = /\$(\d{5,6})\.0k\b/gi;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function daysBetween(dateA: string, dateB: string): number | null {
  if (!ISO_DATE.test(dateA) || !ISO_DATE.test(dateB)) return null;
  const a = Date.parse(`${dateA}T00:00:00Z`);
  const b = Date.parse(`${dateB}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86400000);
}

function cleanSalaryLabel(rawSal: string): string {
  if (!rawSal) return '';
  return rawSal.replace(TYPO_102K, (_, n) => {
    const formatted = Number.parseInt(n, 10).toLocaleString('en-US');
    return `$${formatted}`;
  });
}

export function classifyAndScore(
  entry: JobInput,
  todayIso?: string,
  jdInfo?: JdIntel,
  profile: CompiledProfile = defaultExampleProfile(),
): ScoredJob {
  const effectiveToday = todayIso && todayIso.trim() ? todayIso : '2026-11-21';
  const role = entry.role ?? '';
  const company = entry.company ?? '';
  const workType = entry.workType ?? 'Not specified';
  const rawMeta = entry.rawMeta ?? '';

  const cls = jdInfo?.classification ?? '';
  const subc = jdInfo?.subclassification ?? '';
  let sector: Sector = 'Other';
  if (RETAIL_PRIMARY.test(role) && !RETAIL_EXCLUDE.test(role)) {
    sector = 'Retail';
  } else if (ADMIN_PRIMARY.test(role) && !ADMIN_EXCLUDE.test(role)) {
    sector = 'Office Admin';
  } else if (RETAIL_SALES_FALLBACK.test(role)) {
    sector = 'Retail';
  } else if (
    !NON_TECH_DOMAIN.test(role) &&
    !(cls !== '' && NON_TECH_CLASSIFICATION.test(cls)) &&
    (TECH_ROLE.test(role) || (subc !== '' && TECH_SUBC.test(subc)))
  ) {
    sector = 'Tech';
  }

  const loc = scoreLocation(entry.location, role, jdInfo, profile);
  const fit = scoreFitFromJd(entry, sector, jdInfo);

  let rating: number;
  if (fit.fitScore >= 3.8) {
    rating = round1(0.55 * fit.fitScore + 0.45 * loc.locScore);
  } else {
    const weighted = round1(0.75 * fit.fitScore + 0.25 * loc.locScore);
    rating = Math.min(round1(fit.fitScore + 0.4), weighted);
  }
  if (loc.locScore <= 2.8) {
    rating = Math.min(rating, round1(loc.locScore + 0.5));
  }

  const isSupportRole = SUPPORT_ROLE.test(role);
  const isGraduateOrJunior = GRAD_OR_JUNIOR.test(role);

  let resumeTrack: ResumeTrack = 'Tech';
  if (sector === 'Retail' || sector === 'Office Admin' || sector === 'Other') {
    resumeTrack = 'Retail & Admin';
  } else if (isSupportRole && !IT_SUPPORT_TRACK_EXCLUDE.test(role)) {
    resumeTrack = 'IT Support';
  }

  let clMode: ClMode = 'quick';
  if (sector === 'Tech' && (!CASUAL_OR_PT.test(workType) || isGraduateOrJunior)) {
    clMode = 'agy';
  } else if (sector === 'Office Admin' && ADMIN_AGY_TRIGGER.test(`${company} ${role}`)) {
    clMode = 'agy';
  }

  const closes = entry.closes ?? '';
  const posted = entry.posted ?? '';
  let timing = 'Active listing';
  let urgent = false;
  if (closes) {
    timing = `Closes ${closes}`;
    const days = daysBetween(effectiveToday, closes);
    if (days !== null && days >= 0 && days <= 9) {
      urgent = true;
    }
  } else if (posted) {
    timing = `Posted ${posted}`;
  } else if (rawMeta) {
    const s = rawMeta.replace(CLEAN_TIMING_SOURCE, '').replace(CLEAN_TIMING_WORKTYPE, '').trim();
    timing = s || 'Active listing';
  }

  const notClosed = !jdInfo?.closed;
  const fresh =
    notClosed &&
    ((Boolean(posted) && posted >= '2026-11-06') ||
      (Boolean(closes) && closes >= effectiveToday) ||
      FRESH_SOURCE.test(rawMeta));

  const rawSal = jdInfo?.salaryLabel && !EXC_SALARY.test(jdInfo.salaryLabel) ? jdInfo.salaryLabel : '';
  const salary = cleanSalaryLabel(rawSal);

  const noteParts: string[] = [];
  if (loc.transitNote) noteParts.push(loc.transitNote);
  if (salary) noteParts.push(salary);
  if (jdInfo?.workArrangement) noteParts.push(jdInfo.workArrangement);
  if (jdInfo?.jdSummary) {
    noteParts.push(jdInfo.jdSummary);
  } else if (fit.reason) {
    noteParts.push(fit.reason);
  } else if (jdInfo?.teaser) {
    noteParts.push(jdInfo.teaser.length > 140 ? jdInfo.teaser.slice(0, 140) : jdInfo.teaser);
  } else if (sector === 'Retail') {
    noteParts.push(profile.fit.summaryNotes.retail);
  } else if (sector === 'Office Admin') {
    noteParts.push(profile.fit.summaryNotes.officeAdmin);
  } else if (sector === 'Other') {
    noteParts.push('Outside target sectors (Tech / Office Admin / Retail)');
  } else if (resumeTrack === 'IT Support') {
    noteParts.push(profile.fit.summaryNotes.itSupport);
  } else {
    noteParts.push(profile.fit.summaryNotes.tech);
  }

  if (isUndisclosedCompany(company)) {
    noteParts.push('Undisclosed employer');
  }

  return {
    sector,
    resolvedLocation: loc.resolvedLocation,
    hills: loc.hills,
    metroCbd: loc.metroCbd,
    locScore: loc.locScore,
    fitScore: fit.fitScore,
    licenceRisk: fit.licenceRisk,
    rating,
    salary,
    resumeTrack,
    clMode,
    timing,
    urgent,
    fresh,
    note: noteParts.join(' · '),
  };
}

function lookupJdIntel(entry: JobInput, registry?: JdIntelRegistry): JdIntel | undefined {
  if (!registry) return undefined;
  if (entry.seekId && registry.bySeekId?.[entry.seekId]) {
    return registry.bySeekId[entry.seekId];
  }
  const wfaId = extractWfaId(entry.url);
  if (wfaId && registry.byWfaId?.[wfaId]) {
    return registry.byWfaId[wfaId];
  }
  const liId = extractLiId(entry.url);
  if (liId && registry.byLiId?.[liId]) {
    return registry.byLiId[liId];
  }
  return undefined;
}

function matchTracker(raw: JobInput, tracker: TrackerIndex): TrackerMatch | undefined {
  const m1 = tracker.byUrl.get(stripTrailingSlash(raw.url));
  if (m1) return m1;
  const m2 = tracker.byUrl.get(stripQueryAndTrailingSlash(raw.url));
  if (m2) return m2;
  if (raw.seekId) {
    const m3 = tracker.bySeekId.get(raw.seekId);
    if (m3) return m3;
  }
  const wfaId = extractWfaId(raw.url);
  if (wfaId) {
    const m4 = tracker.byWfaId.get(wfaId);
    if (m4) return m4;
  }
  return tracker.byCompanyRole.get(normKey(raw.company, raw.role));
}

export function compareCatalogJobs(a: CatalogJob, b: CatalogJob): number {
  if (b.rating !== a.rating) return b.rating - a.rating;
  if (b.fitScore !== a.fitScore) return b.fitScore - a.fitScore;
  if (b.locScore !== a.locScore) return b.locScore - a.locScore;
  if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
  const ac = a.closes || '9999-12-31';
  const bc = b.closes || '9999-12-31';
  if (ac !== bc) return ac < bc ? -1 : 1;
  if (a.posted === b.posted) return 0;
  return b.posted > a.posted ? 1 : -1;
}

export function buildJobsCatalogFromMarkdown(
  pipelineMd: string,
  trackerMd: string,
  todayIso?: string,
  registry?: JdIntelRegistry,
  profile: CompiledProfile = defaultExampleProfile(),
): CatalogResult {
  const entries = parsePipelineText(pipelineMd);
  const tracker = parseTrackerText(trackerMd);
  return buildJobsCatalog(entries, tracker, todayIso, registry, profile);
}

export function buildJobsCatalog(
  rawEntries: JobInput[],
  tracker?: TrackerIndex,
  todayIso?: string,
  registry?: JdIntelRegistry,
  profile: CompiledProfile = defaultExampleProfile(),
): CatalogResult {
  const effectiveTracker: TrackerIndex = tracker ?? {
    byUrl: new Map(),
    bySeekId: new Map(),
    byWfaId: new Map(),
    byCompanyRole: new Map(),
  };

  const bySeek = new Map<string, CatalogJob>();
  const byTitle = new Map<string, CatalogJob>();
  const merged: CatalogJob[] = [];

  for (const raw of rawEntries) {
    const jdInfo = lookupJdIntel(raw, registry);
    const scored = classifyAndScore(raw, todayIso, jdInfo, profile);
    const linkObj: JobLink = {
      label: raw.linkLabel || raw.portal || 'Portal',
      portal: raw.portal || 'Other',
      url: raw.url,
    };

    let existing: CatalogJob | undefined;
    if (raw.seekId && bySeek.has(raw.seekId)) {
      existing = bySeek.get(raw.seekId);
    } else if (!isUndisclosedCompany(raw.company)) {
      const ck = normKey(raw.company, raw.role);
      if (byTitle.has(ck)) {
        existing = byTitle.get(ck);
      }
    }

    if (existing) {
      if (!existing.links.some((l) => l.url === linkObj.url)) {
        existing.links.push(linkObj);
      }
      if (!existing.closes && raw.closes) {
        existing.closes = raw.closes;
        existing.timing = scored.timing;
        existing.urgent = scored.urgent;
      }
      existing.fresh = existing.fresh || scored.fresh;
      continue;
    }

    const tr = matchTracker(raw, effectiveTracker);
    const id = makeJobId(raw.seekId, raw.portal, raw.url, raw.company, raw.role);
    const rec: CatalogJob = {
      id,
      sector: scored.sector,
      company: raw.company,
      role: raw.role,
      location: scored.resolvedLocation,
      hills: scored.hills,
      metroCbd: scored.metroCbd,
      workType: raw.workType || 'Not specified',
      salary: scored.salary,
      timing: scored.timing,
      posted: raw.posted ?? '',
      closes: raw.closes ?? '',
      urgent: scored.urgent,
      fresh: scored.fresh,
      locScore: scored.locScore,
      fitScore: scored.fitScore,
      licenceRisk: scored.licenceRisk,
      rating: scored.rating,
      resumeTrack: scored.resumeTrack,
      clMode: scored.clMode,
      note: scored.note,
      triageStatus: raw.triageStatus ?? 'Todo',
      trackerNum: tr ? tr.num : null,
      trackerStatus: tr ? tr.status : null,
      links: [linkObj],
    };

    if (raw.seekId) bySeek.set(raw.seekId, rec);
    if (!isUndisclosedCompany(raw.company)) byTitle.set(normKey(raw.company, raw.role), rec);
    merged.push(rec);
  }

  merged.sort(compareCatalogJobs);

  const counts: CatalogCounts = {
    total: merged.length,
    fresh: 0,
    tech: 0,
    officeAdmin: 0,
    retail: 0,
    other: 0,
    hills: 0,
    metroCbd: 0,
    urgent: 0,
  };
  for (const job of merged) {
    if (job.fresh) counts.fresh += 1;
    if (job.sector === 'Tech') counts.tech += 1;
    else if (job.sector === 'Office Admin') counts.officeAdmin += 1;
    else if (job.sector === 'Retail') counts.retail += 1;
    else if (job.sector === 'Other') counts.other += 1;
    if (job.hills) counts.hills += 1;
    if (job.metroCbd) counts.metroCbd += 1;
    if (job.urgent) counts.urgent += 1;
  }

  return {
    generatedAt: new Date().toISOString(),
    counts,
    jobs: merged,
  };
}
