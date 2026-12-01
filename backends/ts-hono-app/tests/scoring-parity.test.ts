import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  scoreLocation,
  classifyAndScore,
  buildJobsCatalogFromMarkdown,
  loadProfileFromFile,
  normalizeSeekUrl,
  parseSeekApiItem,
  parseGenericHtmlJob,
  buildEffortTypstSource,
  MAX_WORKFORCE_BYTES,
} from '../src/domain/index.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
const vectors = JSON.parse(
  readFileSync(join(REPO_ROOT, 'contracts/fixtures/scoring-vectors.json'), 'utf8'),
);
const parityProfile = loadProfileFromFile(join(REPO_ROOT, 'contracts/fixtures/sydney-nw-profile.json'));

test('URL canonicalization matches all golden vectors', () => {
  for (const tc of vectors.urlCases) {
    const got = normalizeSeekUrl(tc.input);
    assert.deepEqual(got, tc.expected, `urlCase ${tc.input}`);
  }
});

test('Location scoring matches all 23 golden vectors', () => {
  for (const tc of vectors.locationCases) {
    const got = scoreLocation(tc.rawLocation, tc.role, tc.jdInfo ?? {}, parityProfile);
    assert.deepEqual(got, tc.expected, `locationCase ${tc.id}`);
  }
});

test('Triage scoring matches all 20 golden vectors', () => {
  for (const tc of vectors.scoreCases) {
    const got = classifyAndScore(tc.entry, vectors.todayIso, tc.jdInfo ?? {}, parityProfile);
    assert.deepEqual(got, tc.expected, `scoreCase ${tc.id}`);
  }
});

test('Catalog dedup and sorting matches golden vector', () => {
  const cc = vectors.catalogCase;
  const got = buildJobsCatalogFromMarkdown(cc.pipelineMd, cc.trackerMd, vectors.todayIso, cc.jdIntel, parityProfile);
  assert.deepEqual(got.counts, cc.expected.counts);
  assert.equal(got.jobs.length, cc.expected.jobs.length);
  for (let i = 0; i < cc.expected.jobs.length; i += 1) {
    const ej = cc.expected.jobs[i];
    const aj = { ...got.jobs[i] } as Record<string, unknown>;
    delete aj.triageStatus;
    assert.deepEqual(aj, ej, `catalog job[${i}]`);
  }
});

test('SEEK mapper, JSON-LD parser, and Typst builder smoke checks', () => {
  const seek = parseSeekApiItem(
    {
      id: 96128691,
      title: 'Graduate Software Engineer',
      companyName: 'RecordPoint',
      locations: [{ label: 'Sydney CBD, NSW' }],
      workTypes: ['Full time'],
      listingDate: '2026-11-28T03:00:00Z',
      salaryLabel: '$75k + super',
      teaser: 'Build APIs.',
      bulletPoints: ['TypeScript', 'Java'],
      classifications: [
        {
          classification: { description: 'Information & Communication Technology' },
          subclassification: { description: 'Developers/Programmers' },
        },
      ],
      workArrangements: { displayText: 'Hybrid' },
    },
    '96128691',
  );
  assert.equal(seek.seekId, '96128691');
  assert.equal(seek.company, 'RecordPoint');
  assert.equal(seek.workArrangement, 'Hybrid');

  const ld = parseGenericHtmlJob(
    `<script type="application/ld+json">{"@type":"JobPosting","title":"Junior Dev","hiringOrganization":{"name":"Acme"},"datePosted":"2026-11-20","employmentType":"FULL_TIME","jobLocation":{"address":{"addressLocality":"Sydney","addressRegion":"NSW"}}}</script>`,
  );
  assert.equal(ld.fetched, true);
  assert.equal(ld.source, 'json-ld');
  assert.equal(ld.company, 'Acme');

  assert.equal(MAX_WORKFORCE_BYTES, 3 * 1024 * 1024);
  const typ = buildEffortTypstSource(
    {
      from: '2026-11-01',
      to: '2026-11-30',
      generatedOn: '2026-12-01',
      total: 1,
      withEvidence: 1,
      missingEvidence: 0,
      rows: [
        {
          num: 62,
          date: '2026-11-21',
          dateBasis: 'status-log',
          company: 'Acme #1 & Co',
          role: 'Graduate Dev',
          status: 'Applied',
          via: 'seek.com.au',
          reference: 'REQ-42',
          url: 'https://www.seek.com.au/job/95257509',
          evidenceFiles: ['01-confirm.png'],
        },
      ],
    },
    true,
  );
  assert.ok(typ.includes('#image("/data/evidence/62/01-confirm.png"'));
});
