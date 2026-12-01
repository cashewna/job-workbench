import type { CompBand } from './types.ts';

const TYPO_102K = /\$(\d{5,6})\.0k\b/gi;
const DAILY_MATCH = /\$?\s*(\d{3,4}(?:,\d{3})?)\s*(?:[-\u2013to]+\s*\$?\s*(\d{3,4}(?:,\d{3})?))?\s*(?:p\.?d\.?|per\s+day|\/day)/gi;
const UP_TO_DAILY = /up\s+to\s+\$\s*(1,\d{3}|\d{3})\b/i;
const DAY_SUPER_CONTRACT = /day|super|contract/i;
const ANNUAL_HINT = /k\b|per\s+year|p\.?a/i;
const K_NUMS = /\$\s*(\d{2,3})\s*k\b/gi;
const FULL_NUMS = /(?:\$|AUD\s*)(\d{2,3},\d{3}|\d{5,6})\b/gi;

function parseNum(s: string): number {
  return Number.parseFloat(s.replace(/,/g, ''));
}

export function parseCompBand(text: string | undefined): CompBand {
  if (!text) return { band: 'unknown', detail: '' };
  const normalized = text.replace(TYPO_102K, (_, n) => `$${n}`);

  let maxDaily = 0;
  DAILY_MATCH.lastIndex = 0;
  for (const m of normalized.matchAll(DAILY_MATCH)) {
    const a = parseNum(m[1]);
    const b = m[2] ? parseNum(m[2]) : a;
    if (Number.isFinite(b) && b > maxDaily) maxDaily = b;
  }
  if (maxDaily === 0) {
    const upTo = UP_TO_DAILY.exec(normalized);
    if (upTo && DAY_SUPER_CONTRACT.test(normalized) && !ANNUAL_HINT.test(normalized)) {
      maxDaily = parseNum(upTo[1]);
    }
  }
  if (maxDaily >= 650) return { band: 'senior', detail: `$${Math.round(maxDaily)}/day` };
  if (maxDaily >= 550) return { band: 'mid', detail: `$${Math.round(maxDaily)}/day` };

  const allAnnual: number[] = [];
  for (const m of normalized.matchAll(K_NUMS)) {
    allAnnual.push(Number.parseFloat(m[1]) * 1000);
  }
  for (const m of normalized.matchAll(FULL_NUMS)) {
    const n = parseNum(m[1]);
    if (n >= 40000 && n <= 500000) allAnnual.push(n);
  }

  if (allAnnual.length > 0) {
    const minAnnual = Math.min(...allAnnual);
    const maxAnnual = Math.max(...allAnnual);
    if (maxAnnual >= 135000 || minAnnual >= 130000) {
      return { band: 'senior', detail: `up to $${Math.round(maxAnnual / 1000)}k` };
    }
    if (minAnnual >= 112000 || (maxAnnual >= 125000 && minAnnual >= 95000)) {
      return { band: 'mid', detail: `up to $${Math.round(maxAnnual / 1000)}k` };
    }
    if (maxAnnual <= 115000) {
      return { band: 'junior', detail: `$${Math.round(minAnnual / 1000)}k-$${Math.round(maxAnnual / 1000)}k` };
    }
  }

  return { band: 'unknown', detail: '' };
}
