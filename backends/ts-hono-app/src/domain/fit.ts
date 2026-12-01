import { parseCompBand } from './comp-band.ts';
import type { FitScore, JdIntel, JobInput, Sector } from './types.ts';

const LICENCE_DEALBREAKER = /\b(?:driver['\u2019]?s?\s+licen[cs]e|valid\s+licen[cs]e|current\s+licen[cs]e|own\s+(?:car|vehicle)|mobile\s+computer\s+repair|home\s+it\s+support)\b/i;
const BROTHEL = /\bbrothel\b/i;
const NON_ENGLISH = /\b(?:arabic|mandarin|cantonese)\b/i;
const PHD = /\bphd\b/i;
const PROPRIETARY_TECH = /\b(?:ichris|chris21|iwf21|sap\b|s\/4hana|dynamics 365|d365|ab initio|outsystems|jobpac|payapps|servicenow|citrix|best practice knowledge|fpga|quantitative research)\b/i;
const MASTERS_INDUSTRY = /\bmasters\s*\+\s*industry experience/i;

const SUPPORT_ROLE = /\b(it support|service desk|help ?desk|desktop support|application support|technical support|support engineer|support analyst|support technician|systems engineer|system administrator|systems administrator|network|it business support|cloud support|software tester)\b/i;
const GRAD_OR_JUNIOR = /\b(graduate|grad\b|junior|intern|internship|trainee|entry[- ]level|associate|pathway|graduates? encouraged|open to graduates|work experience is not essential|no experience required|kick[- ]?start your (?:it|career|software)|first[- ]line it support|level 1 support analyst|technical support rotation)\b/i;
const RESCUED_ENTRY = /\b(graduates? encouraged|open to graduates|work experience is not essential|no experience required|kick[- ]?start your (?:it|career|software)|first[- ]line it support|level 1 support analyst|technical support rotation|trainee(?:ship)?)\b/i;

const NON_TECH_SUBC = /^(Event Management|Account & Relationship Management|Sales Representatives\/Consultants|Product Management & Development)$/i;
const NON_TECH_GRAD_ROLE = /\b(business development graduate|mainfreight graduate|national events intern|revenue product operations|insurance product|client partner intern)\b/i;
const GIG_BUILD_IT = /\bbuild your own it business\b/i;
const GIG_QA_RATER = /\bquality assurance rater\b/i;
const GIG_HOURLY = /\$23\s*per\s*hour/i;

const SENIOR_ROLE_TITLE = /\b(senior|lead|principal|staff|architect|manager|head of|mid[- ]level|iii\b|ii\b|level 3|level 2-3|l2\/l3|l2\/3)\b/i;
const SENIOR_JD_BODY = /\b(senior (?:engineer|developer|consultant|analyst|sysadmin|system|support)|lead (?:a high|engineer|developer|tester|analyst)|principal engineer|staff engineer|mid[- ]level|level 3 support|level 2-3 support|l2\/l3|3\+\s*(?:years|yrs)|4\+\s*(?:years|yrs)|5\+\s*(?:years|yrs)|5-7\s*(?:years|yrs)|2-4\s*(?:years|yrs))\b/i;
const COMMERCIAL_EXP = /\b(1-3\+?\s*(?:years|yrs)|1-2\s*(?:years|yrs)|2-3\s*(?:years|yrs)|2\+\s*(?:years|yrs)|experienced (?:devops|software|dental|and capable))\b/i;

const RETAIL_POS = /electronics|tech|optus|jaycar|casual|part[- ]?time|team member|sales assistant|sales associate/i;
const RETAIL_LUXURY = /luxury|rolex|hermes|dior|montblanc|rebecca vallance|et al|experienced fashion|timepieces/i;
const RETAIL_MANAGER = /\b(?:store|assistant|floor) manager\b/i;

const ADMIN_POS = /junior|data entry|business support|project admin|coordinator|receptionist|client support|administration officer/i;
const ADMIN_MED = /medical|dental|hospital|ivf|veterinary|vet\b|hair|spa/i;
const ADMIN_SPEC = /\bprocurement\b|\bsales support & logistics\b|\bhr administrator\b|\bfinance administration\b/i;

const TECH_OVERLAP = /\b(devops|sre|site reliability|systems? (?:engineer|administrator)|rust|java|typescript|node|postgres|linux|kubernetes|k8s|docker|argo|terraform|ci\/cd)\b/i;
const DOTNET_MISMATCH = /(?:\bc#|(?<![a-z0-9])\.net\b|\bblazor\b|\bazure devops\b|\bshopify plus\b|\bsccm\b|\bintune\b)/i;
const JAVA_RUST_LINUX = /\b(java|rust|linux)\b/i;
const CASUAL_PART_TIME = /\b(casual|part[- ]?time)\b/i;

const ROSTER_24_7 = /\b24\/7 rotating roster|overnight shifts\b/i;
const SCHEDULE_5_DAYS = /\b10am-6:30pm\b|\b5 days per week in the office\b/i;
const GOV_CLERK = /\bclerk grade 5\/6\b/i;
const JUNIOR_WORD = /\bjunior\b/i;

const FIELD_TRAVEL_RISK = /\b(?:field\s+(?:support|technician|engineer)|on-?site\s+(?:it\s+)?support\s+(?:to|across)\s+(?:school\s+|our\s+secure\s+)?(?:clients?|client\s+environments?|customer\s+environments?)|diverse\s+customer\s+environments\s+every\s+day|client\s+sites?\s+in\s+greater\s+sydney|travel\s+to\s+other\s+(?:metropolitan\s+sydney\s+)?offices|regional\s+travel)\b/i;

function clampScore(val: number): number {
  const rounded = Math.round(val * 10) / 10;
  return Math.max(1.2, Math.min(5.0, rounded));
}

export function scoreFitFromJd(entry: JobInput, sector: Sector, jdInfo?: JdIntel): FitScore {
  const jdParts: string[] = [];
  const compParts: string[] = [];
  if (jdInfo) {
    if (jdInfo.teaser) jdParts.push(jdInfo.teaser);
    if (jdInfo.bulletPoints) jdParts.push(...jdInfo.bulletPoints.filter(Boolean));
    if (jdInfo.jdSummary) jdParts.push(jdInfo.jdSummary);
    if (jdInfo.criteria) jdParts.push(...jdInfo.criteria.filter(Boolean));

    if (jdInfo.salaryLabel) compParts.push(jdInfo.salaryLabel);
    if (jdInfo.teaser) compParts.push(jdInfo.teaser);
    if (jdInfo.bulletPoints?.length) compParts.push(jdInfo.bulletPoints.join(' '));
  }
  const jdText = jdParts.join(' ');
  const role = entry.role ?? '';
  const fullText = `${role} ${jdText}`;
  const compText = compParts.join(' ');
  const subc = jdInfo?.subclassification ?? '';

  if (jdInfo?.fitScore !== undefined && jdInfo.fitScore !== null) {
    return {
      fitScore: clampScore(jdInfo.fitScore),
      reason: jdInfo.jdSummary ?? '',
      licenceRisk: Boolean(jdInfo.licenceRisk),
    };
  }

  if (jdInfo?.closed) {
    return { fitScore: 1.5, reason: 'Listing closed / expired', licenceRisk: Boolean(jdInfo.licenceRisk) };
  }
  if (LICENCE_DEALBREAKER.test(fullText)) {
    return { fitScore: 1.4, reason: "Requires driver's licence / own vehicle or mobile home visits", licenceRisk: true };
  }
  if (BROTHEL.test(jdText)) {
    return { fitScore: 1.2, reason: 'Outside target workplaces (adult venue)', licenceRisk: false };
  }
  if (NON_ENGLISH.test(fullText)) {
    return { fitScore: 1.6, reason: 'Requires fluent non-English language not in cv.md', licenceRisk: false };
  }
  if (PHD.test(fullText)) {
    return { fitScore: 1.8, reason: 'PhD-level research internship', licenceRisk: false };
  }
  if (PROPRIETARY_TECH.test(fullText)) {
    return { fitScore: 2.0, reason: 'Specialist enterprise/proprietary platform not in cv.md', licenceRisk: false };
  }
  if (MASTERS_INDUSTRY.test(fullText)) {
    return { fitScore: 2.2, reason: 'Requires Masters + asset-finance industry experience', licenceRisk: false };
  }

  const comp = parseCompBand(compText);
  const isSupportRole = SUPPORT_ROLE.test(role);
  const isGraduateOrJunior = GRAD_OR_JUNIOR.test(fullText);
  const isExplicitlyRescuedEntry = RESCUED_ENTRY.test(fullText);

  if ((sector === 'Tech' || sector === 'Other') && (NON_TECH_SUBC.test(subc) || NON_TECH_GRAD_ROLE.test(role))) {
    return { fitScore: 2.5, reason: 'Non-software/support graduate or sales/events stream', licenceRisk: false };
  }
  if (GIG_BUILD_IT.test(jdText) || GIG_QA_RATER.test(role) || GIG_HOURLY.test(compText)) {
    return { fitScore: 2.4, reason: 'Piecework / independent contractor gig rather than salaried/support career path', licenceRisk: false };
  }

  const isSeniorRoleTitle = SENIOR_ROLE_TITLE.test(role);
  const isSeniorJdBody = SENIOR_JD_BODY.test(jdText);
  const isSeniorJd = !isExplicitlyRescuedEntry && (isSeniorRoleTitle || isSeniorJdBody);
  const isCommercialExpJd = !isExplicitlyRescuedEntry && sector !== 'Retail' && COMMERCIAL_EXP.test(fullText);

  let fitScore = 4.2;
  let reason = '';

  if (sector === 'Retail') {
    fitScore = 4.7;
    if (RETAIL_POS.test(fullText)) fitScore += 0.2;
    if (RETAIL_LUXURY.test(fullText)) fitScore -= 0.6;
    if (RETAIL_MANAGER.test(role)) fitScore -= 0.7;
  } else if (sector === 'Office Admin') {
    fitScore = 4.2;
    if (ADMIN_POS.test(fullText)) fitScore += 0.2;
    if (ADMIN_MED.test(fullText)) fitScore -= 0.4;
    if (ADMIN_SPEC.test(role)) fitScore -= 0.5;
  } else if (sector === 'Other') {
    fitScore = 2.2;
    reason = 'Outside target sectors (Tech / Office Admin / Retail)';
  } else {
    if (isExplicitlyRescuedEntry) {
      fitScore = 4.7;
      reason = 'JD explicitly welcomes graduates / entry-level applicants';
    } else if (isGraduateOrJunior) {
      fitScore = 4.6;
    } else if (isSupportRole) {
      fitScore = 4.4;
    } else {
      fitScore = 3.8;
    }

    if (TECH_OVERLAP.test(fullText)) fitScore += 0.2;
    if (DOTNET_MISMATCH.test(fullText)) {
      fitScore -= JAVA_RUST_LINUX.test(fullText) ? 0.2 : 0.4;
    }
    if (CASUAL_PART_TIME.test(entry.workType ?? '')) fitScore += 0.1;
  }

  if (sector !== 'Retail' && isSeniorJd) {
    fitScore = Math.min(fitScore - 0.8, 2.5);
  } else if (isCommercialExpJd) {
    fitScore = Math.min(fitScore - 0.6, 3.0);
  }

  if (ROSTER_24_7.test(fullText)) fitScore -= 0.4;
  if (SCHEDULE_5_DAYS.test(fullText) && sector === 'Tech') fitScore -= 0.2;

  const isExplicitGovJunior = GOV_CLERK.test(fullText) && JUNIOR_WORD.test(role);
  if (comp.band === 'senior' && !isGraduateOrJunior) {
    fitScore = Math.min(fitScore, 2.2);
    reason = `Senior/specialist pay band (${comp.detail})`;
  } else if (comp.band === 'mid' && !isExplicitGovJunior && !isGraduateOrJunior) {
    fitScore = Math.min(fitScore, 2.6);
    reason = `Mid/senior pay band (${comp.detail})`;
  } else if (comp.band === 'mid' && !isExplicitGovJunior && isGraduateOrJunior) {
    fitScore = Math.min(fitScore, 2.8);
    reason = `Pay band (${comp.detail}) implies commercial experience`;
  }

  const hasFieldTravelRisk = FIELD_TRAVEL_RISK.test(fullText);
  let licenceRisk = false;
  if (hasFieldTravelRisk) {
    licenceRisk = true;
    fitScore = Math.min(fitScore - 1.2, 2.8);
    if (!reason) {
      reason = "Multi-site / field travel: verify driver's licence requirement";
    }
  }

  return { fitScore: clampScore(fitScore), reason, licenceRisk };
}
