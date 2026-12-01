import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildEffortTypstSource,
  defaultExampleProfile,
  MAX_REPORT_BYTES,
  type EffortReportInput,
  type ReportPreset,
} from '../domain/index.ts';

export interface EffortPdfResult {
  filename: string;
  downloadUrl: string;
  sizeBytes: number;
  underLimit: boolean;
  listOnly: boolean;
  fallbackApplied: boolean;
  total: number;
  withEvidence: number;
  missingEvidence: number;
}

const IMAGE_LINE_RE = /^([ \t]*)#align\(center\)\[#image\("\/data\/evidence\/([^"]+)",[^\]]*\)\]/gm;

export function guardMissingEvidenceImages(source: string, dataDir: string): string {
  return source.replace(IMAGE_LINE_RE, (full, indent: string, relPath: string) => {
    const diskPath = join(dataDir, 'evidence', relPath);
    if (existsSync(diskPath)) return full;
    return `${indent}#align(center)[#text(size: 7.5pt, fill: muted)[(Evidence file not on disk)]]`;
  });
}

function runTypstCompile(source: string, dataDir: string, outPdfPath: string): number {
  const workDir = mkdtempSync(join(tmpdir(), 'jw-typst-'));
  try {
    symlinkSync(dataDir, join(workDir, 'data'));
    const typPath = join(workDir, 'effort.typ');
    writeFileSync(typPath, guardMissingEvidenceImages(source, dataDir), 'utf8');
    const res = spawnSync('typst', ['compile', '--root', workDir, typPath, outPdfPath], {
      encoding: 'utf8',
    });
    if (res.status !== 0) {
      throw new Error(`typst compile failed (${res.status}): ${res.stderr || res.stdout}`);
    }
    return statSync(outPdfPath).size;
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

export function compileEffortPdf(
  report: EffortReportInput,
  dataDir: string,
  requestedListOnly: boolean,
  candidateName?: string | null,
  candidateContact?: string | null,
  preset: ReportPreset = defaultExampleProfile().reportPreset,
): EffortPdfResult {
  const outDir = join(dataDir, 'output/workforce-australia');
  mkdirSync(outDir, { recursive: true });
  const maxBytes = preset.maxBytes > 0 ? preset.maxBytes : MAX_REPORT_BYTES;

  const suffix = requestedListOnly ? '-list-only' : '';
  let filename = `job-search-effort-${report.from}-to-${report.to}${suffix}.pdf`;
  let outPdfPath = join(outDir, filename);

  let sizeBytes = runTypstCompile(
    buildEffortTypstSource(report, !requestedListOnly, candidateName, candidateContact, preset),
    dataDir,
    outPdfPath,
  );
  let fallbackApplied = false;
  let finalListOnly = requestedListOnly;

  if (!requestedListOnly && sizeBytes >= maxBytes) {
    filename = `job-search-effort-${report.from}-to-${report.to}-list-only.pdf`;
    outPdfPath = join(outDir, filename);
    sizeBytes = runTypstCompile(
      buildEffortTypstSource(report, false, candidateName, candidateContact, preset),
      dataDir,
      outPdfPath,
    );
    fallbackApplied = true;
    finalListOnly = true;
  }

  return {
    filename,
    downloadUrl: `/api/effort-pdf/${encodeURIComponent(filename)}`,
    sizeBytes,
    underLimit: sizeBytes < maxBytes,
    listOnly: finalListOnly,
    fallbackApplied,
    total: report.total,
    withEvidence: report.withEvidence,
    missingEvidence: report.missingEvidence,
  };
}
