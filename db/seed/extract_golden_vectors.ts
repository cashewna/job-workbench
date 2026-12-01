#!/usr/bin/env bun
/**
 * Extract golden parity test vectors from an external parser module
 * (read-only). Generates `contracts/fixtures/scoring-vectors.json` so Java,
 * TypeScript, and Rust implementations verify exact scoring & classification parity.
 */

import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../..');
const CAREER_OPS_PARSER = process.env.CAREER_OPS_PARSER_PATH;
if (!CAREER_OPS_PARSER) {
  console.error('Set CAREER_OPS_PARSER_PATH to the parser module path before running extract_golden_vectors.ts');
  process.exit(1);
}
const OUT_PATH = join(REPO_ROOT, 'contracts/fixtures/scoring-vectors.json');
const TODAY_ISO = '2026-12-01';

interface GoldenJdInfo {
  salaryLabel?: string;
  teaser?: string;
  bulletPoints?: string[];
  classification?: string;
  subclassification?: string;
  workArrangement?: string;
  locationLabel?: string;
  resolvedLocation?: string;
  fitScore?: number;
  jdSummary?: string;
  closed?: boolean;
  licenceRisk?: boolean;
}

interface GoldenEntry {
  url: string;
  portal: string;
  seekId: string | null;
  company: string;
  role: string;
  location: string;
  workType: string;
  posted: string;
  closes: string;
  rawMeta: string;
}

interface ExternalParserModule {
  normalizeSeekUrl(url: string): unknown;
  scoreLocation(rawLocation: string, role: string, jdInfo: GoldenJdInfo): unknown;
  classifyAndScore(entry: GoldenEntry, todayIso: string, jdInfo: GoldenJdInfo): unknown;
  buildJobsCatalog(
    pipelineMd: string,
    trackerMd: string,
    todayIso: string,
    opts: { jdIntel: unknown },
  ): { jobs: unknown[] };
}

const {
  normalizeSeekUrl,
  scoreLocation,
  classifyAndScore,
  buildJobsCatalog,
} = (await import(pathToFileURL(CAREER_OPS_PARSER).href)) as ExternalParserModule;

const urlCases: readonly string[] = [
  'https://au.seek.com/job/96128691?token=1~abc&tracking=PAC',
  'https://www.seek.com.au/job/95257509',
  'https://sg.jobstreet.com/job/92996157',
  'https://www.workforceaustralia.gov.au/individuals/jobs/details/2355399627',
  'https://www.linkedin.com/jobs/view/junior-developer-4483410641/',
  'https://job-boards.greenhouse.io/acme/jobs/123456',
  'https://careers.example.com/roles/graduate-engineer',
];

const locationCases: ReadonlyArray<{ id: string; rawLocation: string; role: string; jdInfo: GoldenJdInfo }> = [
  { id: 'loc-50-rouse-hill', rawLocation: 'Rouse Hill, Sydney NSW', role: 'IT Support', jdInfo: {} },
  { id: 'loc-50-macquarie-park', rawLocation: 'Sydney NSW', role: 'Graduate Engineer', jdInfo: { teaser: 'Based in Macquarie Park next to Metro.' } },
  { id: 'loc-48-north-sydney', rawLocation: 'North Sydney, NSW', role: 'Junior Developer', jdInfo: {} },
  { id: 'loc-47-cbd-resolved', rawLocation: 'Sydney NSW', role: 'Software Developer', jdInfo: { teaser: 'Located near Wynyard and Martin Place in Sydney CBD.' } },
  { id: 'loc-46-surry-hills', rawLocation: 'Surry Hills, Sydney NSW', role: 'Frontend Developer', jdInfo: {} },
  { id: 'loc-46-remote', rawLocation: 'Sydney NSW', role: 'Backend Engineer', jdInfo: { workArrangement: 'Remote' } },
  { id: 'loc-45-st-leonards', rawLocation: 'Sydney NSW', role: 'Support Analyst', jdInfo: { teaser: 'Walk from St Leonards station.' } },
  { id: 'loc-44-rhodes', rawLocation: 'Rhodes, NSW', role: 'QA Tester', jdInfo: {} },
  { id: 'loc-44-pennant-hills', rawLocation: 'Pennant Hills, NSW', role: 'Admin Officer', jdInfo: {} },
  { id: 'loc-43-parramatta', rawLocation: 'Parramatta, NSW', role: 'Service Desk', jdInfo: {} },
  { id: 'loc-42-west-pennant-hills', rawLocation: 'West Pennant Hills, NSW', role: 'IT Support', jdInfo: {} },
  { id: 'loc-42-generic-sydney', rawLocation: 'Sydney NSW', role: 'Software Engineer', jdInfo: {} },
  { id: 'loc-40-unknown', rawLocation: 'Melbourne VIC', role: 'Software Engineer', jdInfo: {} },
  { id: 'loc-39-newtown', rawLocation: 'Newtown, NSW', role: 'Retail Assistant', jdInfo: {} },
  { id: 'loc-37-alexandria', rawLocation: 'Alexandria, NSW', role: 'Desktop Support', jdInfo: {} },
  { id: 'loc-35-homebush', rawLocation: 'Homebush, NSW', role: 'Junior Sysadmin', jdInfo: {} },
  { id: 'loc-32-airport', rawLocation: 'Sydney International Airport, NSW', role: 'IT Technician', jdInfo: {} },
  { id: 'loc-30-randwick', rawLocation: 'Sydney NSW', role: 'Lab Support', jdInfo: { teaser: 'Campus role in Randwick.' } },
  { id: 'loc-28-dural', rawLocation: 'Dural, NSW', role: 'Support Officer', jdInfo: {} },
  { id: 'loc-24-eastern-creek', rawLocation: 'Eastern Creek, NSW', role: 'Systems Admin', jdInfo: {} },
  { id: 'loc-22-penrith', rawLocation: 'Penrith, NSW', role: 'Helpdesk', jdInfo: {} },
  { id: 'loc-18-glenorie', rawLocation: 'Glenorie, NSW', role: 'IT Assistant', jdInfo: {} },
  { id: 'loc-override', rawLocation: 'Sydney NSW', role: 'Grad', jdInfo: { resolvedLocation: 'Chatswood, NSW' } },
];

const scoreCases: ReadonlyArray<{ id: string; entry: GoldenEntry; jdInfo: GoldenJdInfo }> = [
  {
    id: 'fit-override-evaluated',
    entry: {
      url: 'https://www.seek.com.au/job/95257509',
      portal: 'SEEK',
      seekId: '95257509',
      company: 'RecordPoint',
      role: 'Graduate Software Engineer',
      location: 'Sydney, NSW',
      workType: 'Full time',
      posted: '2026-11-20',
      closes: '',
      rawMeta: 'source: SEEK; Full time',
    },
    jdInfo: {
      fitScore: 4.6,
      resolvedLocation: 'Sydney CBD, NSW',
      jdSummary: 'Evaluated 4.2/5 (Apply): Structured graduate rotation program.',
    },
  },
  {
    id: 'dealbreaker-closed',
    entry: {
      url: 'https://www.seek.com.au/job/95445940',
      portal: 'SEEK',
      seekId: '95445940',
      company: 'Council',
      role: 'IT Officer',
      location: 'Blacktown, NSW',
      workType: 'Full time',
      posted: '2026-11-01',
      closes: '',
      rawMeta: 'source: SEEK',
    },
    jdInfo: { closed: true, licenceRisk: true },
  },
  {
    id: 'dealbreaker-drivers-licence',
    entry: {
      url: 'https://www.seek.com.au/job/90000001',
      portal: 'SEEK',
      seekId: '90000001',
      company: 'MSP Co',
      role: 'Desktop Support Technician',
      location: 'Norwest, NSW',
      workType: 'Full time',
      posted: '2026-11-25',
      closes: '',
      rawMeta: 'source: SEEK',
    },
    jdInfo: { teaser: "Must hold a current driver's licence and own vehicle." },
  },
  {
    id: 'dealbreaker-mandarin',
    entry: {
      url: 'https://www.seek.com.au/job/90000002',
      portal: 'SEEK',
      seekId: '90000002',
      company: 'Global Trade',
      role: 'Junior IT Support',
      location: 'Chatswood, NSW',
      workType: 'Full time',
      posted: '2026-11-25',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { bulletPoints: ['Fluent Mandarin and English required'] },
  },
  {
    id: 'dealbreaker-phd',
    entry: {
      url: 'https://www.seek.com.au/job/90000003',
      portal: 'SEEK',
      seekId: '90000003',
      company: 'Research Lab',
      role: 'AI Intern',
      location: 'Macquarie Park, NSW',
      workType: 'Internship',
      posted: '2026-11-25',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { teaser: 'Enrolled in a PhD program in ML.' },
  },
  {
    id: 'dealbreaker-proprietary-sap',
    entry: {
      url: 'https://www.seek.com.au/job/90000004',
      portal: 'SEEK',
      seekId: '90000004',
      company: 'Enterprise Co',
      role: 'Application Support Analyst',
      location: 'North Sydney, NSW',
      workType: 'Full time',
      posted: '2026-11-25',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { teaser: 'Hands-on SAP S/4HANA and ServiceNow administration.' },
  },
  {
    id: 'dealbreaker-nontech-grad',
    entry: {
      url: 'https://www.seek.com.au/job/90000005',
      portal: 'SEEK',
      seekId: '90000005',
      company: 'Events Co',
      role: 'Graduate Program',
      location: 'Sydney CBD, NSW',
      workType: 'Full time',
      posted: '2026-11-25',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { subclassification: 'Event Management', teaser: 'Coordinate corporate events.' },
  },
  {
    id: 'dealbreaker-piecework',
    entry: {
      url: 'https://www.seek.com.au/job/90000006',
      portal: 'SEEK',
      seekId: '90000006',
      company: 'Gig Co',
      role: 'Quality Assurance Rater',
      location: 'Remote',
      workType: 'Casual',
      posted: '2026-11-25',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { salaryLabel: '$23 per hour', teaser: 'Flexible independent contractor.' },
  },
  {
    id: 'tech-grad-rescue-stack-overlap',
    entry: {
      url: 'https://www.seek.com.au/job/90000007',
      portal: 'SEEK',
      seekId: '90000007',
      company: 'Cloud Startup',
      role: 'Junior Backend Developer',
      location: 'Macquarie Park, NSW',
      workType: 'Full time',
      posted: '2026-11-28',
      closes: '2026-12-08',
      rawMeta: 'source: SEEK',
    },
    jdInfo: {
      salaryLabel: '$75,000 - $85,000',
      workArrangement: 'Hybrid',
      teaser: 'Open to graduates. Stack: Java, TypeScript, Postgres, Docker, Linux, Kubernetes.',
    },
  },
  {
    id: 'tech-dotnet-with-java-rescue',
    entry: {
      url: 'https://www.seek.com.au/job/90000008',
      portal: 'SEEK',
      seekId: '90000008',
      company: 'Mixed Shop',
      role: 'Junior Software Developer',
      location: 'Sydney CBD, NSW',
      workType: 'Full time',
      posted: '2026-11-25',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { teaser: 'Work with C#, .NET, Java, and Linux systems.' },
  },
  {
    id: 'tech-dotnet-no-rescue',
    entry: {
      url: 'https://www.seek.com.au/job/90000009',
      portal: 'SEEK',
      seekId: '90000009',
      company: 'MS Shop',
      role: 'Junior Developer',
      location: 'Parramatta, NSW',
      workType: 'Full time',
      posted: '2026-11-25',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { teaser: 'Build web apps in C# and Blazor on Azure DevOps.' },
  },
  {
    id: 'tech-senior-title-and-salary-cap',
    entry: {
      url: 'https://www.seek.com.au/job/90000010',
      portal: 'SEEK',
      seekId: '90000010',
      company: 'BigBank',
      role: 'Senior DevOps Engineer',
      location: 'Barangaroo, NSW',
      workType: 'Contract / Temp',
      posted: '2026-11-25',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { salaryLabel: '$850 - $950 p.d.', teaser: '5+ years Kubernetes and Terraform.' },
  },
  {
    id: 'tech-mid-salary-seek-typo',
    entry: {
      url: 'https://www.seek.com.au/job/90000011',
      portal: 'SEEK',
      seekId: '90000011',
      company: 'FinTech',
      role: 'Systems Engineer',
      location: 'Sydney CBD, NSW',
      workType: 'Full time',
      posted: '2026-11-25',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { salaryLabel: '$120000.0k', teaser: '2-3 years commercial Linux experience.' },
  },
  {
    id: 'tech-gov-clerk-5-6-junior',
    entry: {
      url: 'https://www.seek.com.au/job/90000012',
      portal: 'SEEK',
      seekId: '90000012',
      company: 'NSW Gov',
      role: 'Junior IT Support Analyst',
      location: 'Parramatta, NSW',
      workType: 'Full time',
      posted: '2026-11-25',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { salaryLabel: '$112,000 - $125,000', teaser: 'Clerk Grade 5/6 role. 24/7 rotating roster.' },
  },
  {
    id: 'tech-field-travel-risk',
    entry: {
      url: 'https://www.seek.com.au/job/90000013',
      portal: 'SEEK',
      seekId: '90000013',
      company: 'SchoolCare IT',
      role: 'IT Support Officer',
      location: 'Bella Vista, NSW',
      workType: 'Full time',
      posted: '2026-11-25',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { teaser: 'Deliver on-site IT support across school client environments and regional travel.' },
  },
  {
    id: 'it-support-wfa-fresh',
    entry: {
      url: 'https://www.workforceaustralia.gov.au/individuals/jobs/details/2355399627',
      portal: 'Workforce AU',
      seekId: null,
      company: 'Undisclosed employer',
      role: 'IT Support Specialist',
      location: 'Macquarie Park, NSW',
      workType: 'Full time',
      posted: '',
      closes: '2026-12-05',
      rawMeta: 'source: Workforce Australia; Full time, closes 2026-12-05',
    },
    jdInfo: {},
  },
  {
    id: 'retail-electronics-casual',
    entry: {
      url: 'https://www.seek.com.au/job/90000014',
      portal: 'SEEK',
      seekId: '90000014',
      company: 'JB Hi-Fi',
      role: 'Retail Sales Assistant',
      location: 'Castle Hill, NSW',
      workType: 'Casual',
      posted: '2026-11-20',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { teaser: 'Consumer electronics sales and POS operation.' },
  },
  {
    id: 'retail-luxury-manager-penalty',
    entry: {
      url: 'https://www.seek.com.au/job/90000015',
      portal: 'SEEK',
      seekId: '90000015',
      company: 'Luxury Maison',
      role: 'Assistant Store Manager - Retail',
      location: 'Sydney CBD, NSW',
      workType: 'Full time',
      posted: '2026-10-20',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { teaser: 'Luxury timepieces Rolex experience required.' },
  },
  {
    id: 'admin-council-agy-cl',
    entry: {
      url: 'https://www.seek.com.au/job/90000016',
      portal: 'SEEK',
      seekId: '90000016',
      company: 'The Hills Shire Council',
      role: 'Administration Officer',
      location: 'Norwest, NSW',
      workType: 'Full time',
      posted: '2026-11-27',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { teaser: 'Client support and project admin in local government.' },
  },
  {
    id: 'admin-dental-procurement-penalty',
    entry: {
      url: 'https://www.seek.com.au/job/90000017',
      portal: 'SEEK',
      seekId: '90000017',
      company: 'Smiles Group',
      role: 'Procurement Administrator',
      location: 'Glenorie, NSW',
      workType: 'Full time',
      posted: '2026-11-27',
      closes: '',
      rawMeta: '',
    },
    jdInfo: { teaser: 'Dental clinic purchasing and supplier management.' },
  },
];

const catalogPipelineMd = [
  '## Pending',
  '- [ ] https://au.seek.com/job/95257509 | RecordPoint | Graduate Software Engineer | Sydney, NSW | source: SEEK; Full time',
  '- [ ] https://www.seek.com.au/job/95257509?tracking=dup | RecordPoint | Graduate Software Engineer | Sydney, NSW | closes 2026-12-09',
  '- [ ] https://www.workforceaustralia.gov.au/individuals/jobs/details/2355399627 | Undisclosed employer | IT Support Specialist | Macquarie Park, NSW | source: Workforce Australia; Full time, closes 2026-12-05',
  '- [ ] https://www.workforceaustralia.gov.au/individuals/jobs/details/2355399628 | Undisclosed employer | IT Support Specialist | Parramatta, NSW | source: Workforce Australia; Full time',
  '- [ ] https://www.linkedin.com/jobs/view/helpdesk-4483410641/ | Beta Corp | Help Desk Officer | North Sydney, NSW | source: LinkedIn; posted: 2026-11-29',
  '- [ ] https://www.seek.com.au/job/96128691 | Beta Corp | Help Desk Officer | North Sydney, NSW | source: SEEK; posted: 2026-11-29',
  '## Processed',
  '- [x] https://www.seek.com.au/job/77777777 | OldCo | Old Role | applied 2026-11-01',
].join('\n');

const catalogTrackerMd = [
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|-----|',
  '| 1 | 2026-11-05 | RecordPoint | Graduate Software Engineer | 4.2/5 | Evaluated | ✅ | - | Grad | [seek.com.au](https://www.seek.com.au/job/95257509) |',
].join('\n');

const catalogJdIntel = {
  bySeekId: {
    '95257509': {
      fitScore: 4.6,
      resolvedLocation: 'Sydney CBD, NSW',
      jdSummary: 'Evaluated 4.2/5 (Apply): Structured graduate rotation program.',
    },
  },
  byWfaId: {},
  byLiId: {},
};

const out = {
  schemaVersion: 1,
  generatedFrom: 'external-parser',
  todayIso: TODAY_ISO,
  urlCases: urlCases.map((input) => ({
    input,
    expected: normalizeSeekUrl(input),
  })),
  locationCases: locationCases.map((c) => ({
    ...c,
    expected: scoreLocation(c.rawLocation, c.role, c.jdInfo),
  })),
  scoreCases: scoreCases.map((c) => ({
    ...c,
    expected: classifyAndScore(c.entry, TODAY_ISO, c.jdInfo),
  })),
  catalogCase: {
    pipelineMd: catalogPipelineMd,
    trackerMd: catalogTrackerMd,
    jdIntel: catalogJdIntel,
    expected: buildJobsCatalog(catalogPipelineMd, catalogTrackerMd, TODAY_ISO, { jdIntel: catalogJdIntel }),
  },
};

writeFileSync(OUT_PATH, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
console.log(
  `Wrote ${OUT_PATH}: ${out.urlCases.length} urlCases, ${out.locationCases.length} locationCases, ` +
    `${out.scoreCases.length} scoreCases, ${out.catalogCase.expected.jobs.length} catalog jobs`,
);
