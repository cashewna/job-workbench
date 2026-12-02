import { describe, expect, test } from 'bun:test';
import {
  GLOSSARY_ENTRIES,
  filterGlossaryEntries,
} from './glossary.ts';

describe('GLOSSARY_ENTRIES', () => {
  test('includes definitions for key ambiguous terms and acronyms', () => {
    const terms = GLOSSARY_ENTRIES.map((e) => e.term.toLowerCase());
    expect(terms.some((t) => t.includes('jd intel override'))).toBe(true);
    expect(terms.some((t) => t.includes('licence'))).toBe(true);
    expect(terms.some((t) => t.includes('evaluated'))).toBe(true);
    expect(terms.some((t) => t.includes('screening / oa'))).toBe(true);
    expect(terms.some((t) => t.includes('quick-swap kit'))).toBe(true);
    expect(terms.some((t) => t.includes('effort report'))).toBe(true);
  });
});

describe('filterGlossaryEntries', () => {
  test('matches across term, aka aliases, and summary case-insensitively', () => {
    const lic = filterGlossaryEntries(GLOSSARY_ENTRIES, 'license', 'all');
    expect(lic.some((e) => e.id === 'licence')).toBe(true);

    const oa = filterGlossaryEntries(GLOSSARY_ENTRIES, 'OA', 'all');
    expect(oa.some((e) => e.id === 'screening-oa')).toBe(true);

    const wfa = filterGlossaryEntries(GLOSSARY_ENTRIES, 'WFA', 'all');
    expect(wfa.some((e) => e.id === 'effort-report')).toBe(true);

    const intel = filterGlossaryEntries(GLOSSARY_ENTRIES, 'jd intel', 'all');
    expect(intel.some((e) => e.id === 'jd-intel-override')).toBe(true);
  });

  test('filters by category cleanly', () => {
    const scoring = filterGlossaryEntries(GLOSSARY_ENTRIES, '', 'scoring');
    expect(scoring.length).toBeGreaterThan(0);
    expect(scoring.every((e) => e.category === 'scoring')).toBe(true);

    const pipeline = filterGlossaryEntries(GLOSSARY_ENTRIES, '', 'pipeline');
    expect(pipeline.length).toBeGreaterThan(0);
    expect(pipeline.every((e) => e.category === 'pipeline')).toBe(true);
  });
});
