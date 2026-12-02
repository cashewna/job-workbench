export type GlossaryCategory = 'scoring' | 'pipeline' | 'tools';

export interface GlossaryEntry {
  id: string;
  term: string;
  aka?: string[];
  category: GlossaryCategory;
  where: string;
  summary: string;
}

export const GLOSSARY_CATEGORIES: readonly {
  id: 'all' | GlossaryCategory;
  label: string;
}[] = [
  { id: 'all', label: 'All' },
  { id: 'scoring', label: 'Scoring & Flags' },
  { id: 'pipeline', label: 'Queue & Pipeline' },
  { id: 'tools', label: 'Tools & Sync' },
];

export const GLOSSARY_ENTRIES: readonly GlossaryEntry[] = [
  {
    id: 'jd-intel-override',
    term: 'JD Intel Override',
    aka: ['Job Description Intel', 'Oferta'],
    category: 'scoring',
    where: 'Inspector',
    summary:
      'Manual override for a job description’s parsed salary label, Fit Score (1.2–5.0), and JD summary notes. Saving triggers the backend to recompute the job’s composite Rating without modifying the original scraped posting.',
  },
  {
    id: 'licence',
    term: 'Licence / Licence check',
    aka: ['License', "Driver's Licence"],
    category: 'scoring',
    where: 'Job Card · Inspector',
    summary:
      'Flag indicating the job description mentions a driver’s licence, own car, or travel requirement. Useful as a quick warning if you rely on public transit.',
  },
  {
    id: 'rating',
    term: 'Rating (Composite Score)',
    aka: ['Score', '0–5.0'],
    category: 'scoring',
    where: 'Job Card · Inspector',
    summary:
      'Overall 1.0–5.0 priority score combining Fit Score, Transit / Location Score, freshness, and rubric weights so high-value local roles float to the top of the Queue.',
  },
  {
    id: 'fit-score',
    term: 'Fit Score',
    aka: ['Fit', '1.2–5.0'],
    category: 'scoring',
    where: 'Job Card · Inspector',
    summary:
      'How closely the role title, skills, and seniority match your target IT Support / Systems / Cloud profile. Can be overridden manually under JD Intel Override.',
  },
  {
    id: 'transit-score',
    term: 'Transit / Location Score',
    aka: ['Transit', 'Loc Score'],
    category: 'scoring',
    where: 'Job Card · Inspector',
    summary:
      'Commute convenience score (1.0–5.0) based on proximity to your configured home corridor (Hills) and Metro / CBD transit hubs.',
  },
  {
    id: 'fresh',
    term: 'Fresh',
    category: 'scoring',
    where: 'Filter Bar · Job Card',
    summary:
      'Job was posted recently (within the configured freshness window, typically the last 7 days) so applying early carries higher response odds.',
  },
  {
    id: 'urgent',
    term: 'Urgent',
    category: 'scoring',
    where: 'Filter Bar · Job Card',
    summary:
      'Job listing has an explicit closing date approaching soon, highlighting roles that need triage before applications close.',
  },
  {
    id: 'triage',
    term: 'Triage (Todo / Saved / Skip)',
    aka: ['S', 'X', 'U shortcuts'],
    category: 'pipeline',
    where: 'Queue · Job Card',
    summary:
      'Inbox workflow state for discovered listings: Todo (unreviewed), Saved (shortlisted to apply), or Skip (hidden from active focus).',
  },
  {
    id: 'evaluated',
    term: 'Evaluated',
    aka: ['Tracker #N: Evaluated'],
    category: 'pipeline',
    where: 'Inspector · Applications',
    summary:
      'Role reviewed and logged in the tracker during evaluation, but not yet submitted as an application. Excluded from "Sent" metrics unless "Include Evaluated" is toggled on.',
  },
  {
    id: 'screening-oa',
    term: 'Screening / OA',
    aka: ['OA', 'Online Assessment', 'Phone Screen'],
    category: 'pipeline',
    where: 'Applications',
    summary:
      'Early-stage employer response after applying: recruiter phone screen, coding challenge, or Online Assessment (OA) before a full interview.',
  },
  {
    id: 'interviewed-rejected',
    term: 'Interviewed & Rejected after interview',
    aka: ['Post-interview rejection'],
    category: 'pipeline',
    where: 'Applications · Sankey',
    summary:
      'In the 3-stage Sankey funnel, Interviewed groups every application that reached at least one interview, then branches into In progress, Offer, or Rejected after interview.',
  },
  {
    id: 'tracker-id',
    term: 'Tracker ID',
    aka: ['#ID', 'application_id'],
    category: 'pipeline',
    where: 'Applications Table',
    summary:
      'Permanent SQLite primary key for each logged application. Never renumbered so evidence folders (evidence/<id>/) and Workforce Australia report references stay intact; sort by Date ▼ for chronological order.',
  },
  {
    id: 'quick-swap-kit',
    term: 'Quick-Swap Kit',
    aka: ['CL', 'Cover Letter', 'Pitch'],
    category: 'tools',
    where: 'Inspector',
    summary:
      'Pre-filled cover letter (CL) templates and short recruiter pitch tailored to the selected job’s company, role, and resume track for fast copy-and-apply.',
  },
  {
    id: 'effort-report',
    term: 'Effort Report (WFA / Typst PDF)',
    aka: ['WFA', 'Workforce Australia', 'Typst'],
    category: 'tools',
    where: 'Topbar · Applications',
    summary:
      'Compiles your logged applications and evidence into a formatted Workforce Australia (WFA) job-search effort PDF using Typst.',
  },
  {
    id: 'email-sync',
    term: 'Sync Gmail / Sync Stalwart',
    aka: ['IMAPS', 'JMAP'],
    category: 'tools',
    where: 'Applications',
    summary:
      'Runs a read-only dry-run scan of Gmail (IMAPS) or Stalwart (JMAP) for application confirmations, rejections, and interview invites, letting you check/uncheck changes before writing to SQLite.',
  },
  {
    id: 'exports',
    term: 'Tracker MD / Jobs CSV',
    aka: ['MD', 'CSV'],
    category: 'tools',
    where: 'Topbar Export · Applications',
    summary:
      'Downloads a Markdown table of logged applications (Tracker MD) or a spreadsheet-ready CSV of the active job queue (Jobs CSV).',
  },
];

/** Filters glossary entries by category and case-insensitive search across term, aka aliases, where, and summary. */
export function filterGlossaryEntries(
  entries: readonly GlossaryEntry[],
  query: string,
  category: 'all' | GlossaryCategory,
): GlossaryEntry[] {
  const q = query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (category !== 'all' && entry.category !== category) return false;
    if (!q) return true;
    const haystack = [
      entry.term,
      ...(entry.aka ?? []),
      entry.where,
      entry.summary,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}
