import { defaultExampleProfile, formatCandidateContact, type ReportPreset } from './profile.ts';
import type { EffortReportInput } from './types.ts';

export const MAX_REPORT_BYTES = 3 * 1024 * 1024;
export const MAX_WORKFORCE_BYTES = MAX_REPORT_BYTES;
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png']);
const ESCAPE_SPECIALS = /([#$*_<>@\[\]`~])/g;

export function escapeTypst(value: string | undefined | null): string {
  if (!value) return '';
  return value
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(ESCAPE_SPECIALS, '\\$1')
    .replace(/\/\//g, '\\/\\/');
}

function typstStr(value: string | undefined | null): string {
  const s = value ?? '';
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function breakUrlForTable(url: string): string {
  return escapeTypst(url).replace(/\./g, '.\u200B').replace(/\//g, '/\u200B');
}

function isImageFile(filename: string): boolean {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return false;
  return IMAGE_EXTS.has(filename.slice(dot).toLowerCase());
}

export function defaultMonthPeriod(todayIso: string): { from: string; to: string } {
  const [yStr, mStr] = todayIso.split('-');
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    from: `${yStr}-${mStr}-01`,
    to: `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function buildEffortTypstSource(
  report: EffortReportInput,
  includeImages: boolean,
  candidateName?: string | null,
  candidateContact?: string | null,
  preset: ReportPreset = defaultExampleProfile().reportPreset,
): string {
  const def = defaultExampleProfile();
  const name = (candidateName ?? '').trim() || def.candidate.fullName;
  const contact = (candidateContact ?? '').trim() || formatCandidateContact(def.candidate);
  const region = (preset.localeRegion || 'US').trim();
  const lines: string[] = [];

  lines.push(
    `#set document(title: ${typstStr(`${preset.documentTitlePrefix} (${report.from} to ${report.to})`)}, author: ${typstStr(name)})`,
  );
  lines.push('#set page(paper: "a4", margin: (x: 15mm, y: 15mm), footer: [');
  lines.push('  #set text(size: 7.5pt, fill: rgb("#475569"))');
  lines.push('  #grid(columns: (1fr, auto),');
  lines.push(`    [Generated on ${escapeTypst(report.generatedOn)} · ${escapeTypst(preset.footerLabel)}],`);
  lines.push('    [Page #context counter(page).display("1 of 1", both: true)],');
  lines.push('  )');
  lines.push('])');
  lines.push(`#set text(font: "Adwaita Sans", size: 9pt, fill: rgb("#0f172a"), lang: "en", region: ${typstStr(region)})`);
  lines.push('#set par(leading: 0.55em)');
  lines.push('');
  lines.push('#let ink = rgb("#0f172a")');
  lines.push('#let muted = rgb("#475569")');
  lines.push('#let accent = rgb("#1d4e89")');
  lines.push('#let border = rgb("#cbd5e1")');
  lines.push('#let soft = rgb("#f1f5f9")');
  lines.push('');
  lines.push('#grid(columns: (1fr, auto), align: (left + bottom, right + bottom),');
  lines.push('  [');
  lines.push(`    #text(size: 16pt, weight: "bold", fill: accent)[${escapeTypst(preset.heading)}]`);
  lines.push('    #v(2pt)');
  lines.push(`    #text(size: 9.5pt, fill: muted)[*Candidate:* ${escapeTypst(name)} · ${escapeTypst(contact)}]`);
  lines.push('  ],');
  lines.push('  [');
  lines.push('    #box(fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: (x: 9pt, y: 6pt))[');
  lines.push('      #set text(size: 8.5pt)');
  lines.push('      *Reporting Period* \\ ');
  lines.push(
    `      #text(font: "Adwaita Mono", size: 8.5pt)[${escapeTypst(report.from)} to ${escapeTypst(report.to)}]`,
  );
  lines.push('    ]');
  lines.push('  ],');
  lines.push(')');
  lines.push('#v(8pt)');
  lines.push('#grid(columns: (1fr, 1fr, 1fr), gutter: 8pt,');
  lines.push('  box(width: 100%, fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: 8pt)[');
  lines.push('    #text(size: 7.5pt, fill: muted)[Number of applications] \\ ');
  lines.push(`    #text(size: 14pt, weight: "bold", fill: accent)[${report.total}]`);
  lines.push('  ],');
  lines.push('  box(width: 100%, fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: 8pt)[');
  lines.push('    #text(size: 7.5pt, fill: muted)[Applications with evidence] \\ ');
  lines.push(`    #text(size: 14pt, weight: "bold", fill: rgb("#15803d"))[${report.withEvidence}]`);
  lines.push('  ],');
  lines.push('  box(width: 100%, fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: 8pt)[');
  lines.push('    #text(size: 7.5pt, fill: muted)[Missing evidence] \\ ');
  const missColor = report.missingEvidence > 0 ? 'rgb("#b45309")' : 'rgb("#475569")';
  lines.push(`    #text(size: 14pt, weight: "bold", fill: ${missColor})[${report.missingEvidence}]`);
  lines.push('  ],');
  lines.push(')');
  lines.push('#v(10pt)');
  lines.push('#text(size: 11pt, weight: "bold", fill: ink)[Submitted Job Applications]');
  lines.push('#v(4pt)');

  if (report.rows.length === 0) {
    lines.push(
      `#box(width: 100%, fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: 12pt)[No submitted applications recorded in this period (${escapeTypst(report.from)} to ${escapeTypst(report.to)}).]`,
    );
  } else {
    lines.push('#table(');
    lines.push('  columns: (24pt, 58pt, 0.95fr, 1.5fr, 1.15fr, 1.25fr),');
    lines.push('  inset: 6pt,');
    lines.push('  stroke: 0.5pt + border,');
    lines.push('  fill: (_, y) => if y == 0 { soft } else { none },');
    lines.push('  align: (left, left, left, left, left, left),');
    lines.push('  table.header(');
    lines.push('    [*\\#*], [*Date*], [*Employer*], [*Position*], [*Applied Via / Ref*], [*Evidence Files*],');
    lines.push('  ),');

    for (const row of report.rows) {
      const viaEsc = escapeTypst(row.via).replace(/\./g, '.\u200B');
      const viaBlock =
        row.reference && row.reference !== '-' && row.reference !== '\u2014'
          ? `[${viaEsc} \\ #text(size: 7.5pt, fill: muted)[Ref: ${escapeTypst(row.reference)}]]`
          : `[${viaEsc}]`;
      const files = row.evidenceFiles ?? [];
      const evBlock =
        files.length > 0
          ? `[#text(font: "Adwaita Mono", size: 7.2pt)[${files.map((f) => escapeTypst(f)).join(' \\ ')}]]`
          : '[#text(fill: muted)[None attached]]';
      const urlBlock = row.url
        ? ` \\ #text(font: "Adwaita Mono", size: 6.8pt, fill: muted)[${breakUrlForTable(row.url)}]`
        : '';

      lines.push(`  [${row.num}],`);
      lines.push(`  [#text(font: "Adwaita Mono", size: 7.8pt)[${escapeTypst(row.date)}]],`);
      lines.push(`  [*${escapeTypst(row.company)}*],`);
      lines.push(`  [${escapeTypst(row.role)}${urlBlock}],`);
      lines.push(`  ${viaBlock},`);
      lines.push(`  ${evBlock},`);
    }
    lines.push(')');
  }

  const anyEvidence = report.rows.some((r) => (r.evidenceFiles?.length ?? 0) > 0);
  if (includeImages && anyEvidence) {
    lines.push('#v(12pt)');
    lines.push('#text(size: 11pt, weight: "bold", fill: ink)[Supporting Confirmation Screenshots & Attachments]');

    for (const row of report.rows) {
      const files = row.evidenceFiles ?? [];
      if (files.length === 0) continue;

      const imageFiles = files.filter(isImageFile);
      const docFiles = files.filter((f) => !isImageFile(f));

      lines.push('#v(8pt)');
      lines.push('#block(breakable: false)[');
      lines.push(
        `  #text(size: 10pt, weight: "bold", fill: accent)[\\#${row.num} - ${escapeTypst(row.company)} - ${escapeTypst(row.role)}]`,
      );
      lines.push('  #h(6pt)');
      lines.push(`  #text(size: 8.5pt, fill: muted)[Applied ${escapeTypst(row.date)}]`);
      lines.push(']');

      if (imageFiles.length > 0) {
        const cols = imageFiles.length === 1 ? '(1fr)' : '(1fr, 1fr)';
        lines.push('#v(4pt)');
        lines.push(`#grid(columns: ${cols}, gutter: 8pt,`);
        for (const imgFile of imageFiles) {
          const typPath = `/data/evidence/${row.num}/${imgFile}`;
          lines.push('  box(width: 100%, stroke: 0.6pt + border, radius: 4pt, inset: 5pt)[');
          lines.push(`    #align(center)[#image(${typstStr(typPath)}, width: 100%, height: 92mm, fit: "contain")]`);
          lines.push('    #v(3pt)');
          lines.push(`    #align(center)[#text(font: "Adwaita Mono", size: 7pt, fill: muted)[${escapeTypst(imgFile)}]]`);
          lines.push('  ],');
        }
        lines.push(')');
      }

      if (docFiles.length > 0) {
        lines.push('#v(4pt)');
        lines.push(
          `#text(size: 8.5pt, fill: muted)[Additional non-image evidence stored in \`data/evidence/${row.num}/\` (attach separately if needed): #text(font: "Adwaita Mono")[${escapeTypst(docFiles.join(', '))}]]`,
        );
      }
    }
  }

  return `${lines.join('\n')}\n`;
}
