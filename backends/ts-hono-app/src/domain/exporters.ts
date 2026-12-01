import type { CatalogJob } from './types.ts';

export interface TrackerRowView {
  num: number;
  date: string;
  company: string;
  role: string;
  scoreLabel: string;
  status: string;
  pdfStatus: string;
  reportRef: string;
  notes: string;
  url: string;
}

function cleanPipe(s: string | undefined | null): string {
  return (s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\|/g, '/').trim();
}

function formatUrlCell(url: string | undefined | null): string {
  if (!url || !url.trim()) return '-';
  const clean = url.trim();
  try {
    const host = new URL(clean).hostname.replace(/^www\./, '');
    return `[${host || 'link'}](${clean})`;
  } catch {
    return cleanPipe(clean);
  }
}

function csvCell(s: string | undefined | null): string {
  if (!s) return '';
  const singleLine = s.replace(/\r\n/g, ' ').replace(/[\r\n]/g, ' ');
  if (!singleLine.includes(',') && !singleLine.includes('"')) return singleLine;
  return `"${singleLine.replace(/"/g, '""')}"`;
}

export function toTrackerMarkdown(rows: TrackerRowView[]): string {
  const lines = [
    '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |',
    '|---|------|---------|------|-------|--------|-----|--------|-------|-----|',
  ];
  for (const r of rows) {
    lines.push(
      `| ${r.num} | ${cleanPipe(r.date)} | ${cleanPipe(r.company)} | ${cleanPipe(r.role)} | ${cleanPipe(r.scoreLabel || '-')} | ${cleanPipe(r.status)} | ${cleanPipe(r.pdfStatus || '❌')} | ${cleanPipe(r.reportRef || '-')} | ${cleanPipe(r.notes)} | ${formatUrlCell(r.url)} |`,
    );
  }
  return `${lines.join('\n')}\n`;
}

export function toJobsCsv(jobs: CatalogJob[]): string {
  const lines = [
    'id,sector,company,role,location,hills,metroCbd,workType,salary,timing,posted,closes,urgent,fresh,locScore,fitScore,licenceRisk,rating,resumeTrack,clMode,triageStatus,trackerNum,trackerStatus,primaryUrl,note',
  ];
  for (const j of jobs) {
    const primaryUrl = j.links[0]?.url ?? '';
    lines.push(
      [
        csvCell(j.id),
        csvCell(j.sector),
        csvCell(j.company),
        csvCell(j.role),
        csvCell(j.location),
        String(j.hills),
        String(j.metroCbd),
        csvCell(j.workType),
        csvCell(j.salary),
        csvCell(j.timing),
        csvCell(j.posted),
        csvCell(j.closes),
        String(j.urgent),
        String(j.fresh),
        String(j.locScore),
        String(j.fitScore),
        String(j.licenceRisk),
        String(j.rating),
        csvCell(j.resumeTrack),
        csvCell(j.clMode),
        csvCell(j.triageStatus),
        j.trackerNum === null ? '' : String(j.trackerNum),
        csvCell(j.trackerStatus ?? ''),
        csvCell(primaryUrl),
        csvCell(j.note),
      ].join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}
