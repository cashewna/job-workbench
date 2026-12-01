import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { effectiveTodayIso, type WorkbenchConfig } from './config.ts';
import type { EvidenceRecord, WorkbenchRepository } from './db/repository.ts';
import {
  classifyAndScore,
  defaultMonthPeriod,
  formatCandidateContact,
  MAX_WORKFORCE_BYTES,
  normalizeSeekUrl,
  toJobsCsv,
  toTrackerMarkdown,
  validateHttpUrl,
  type CatalogJob,
  type CompiledProfile,
  type JdIntel,
  type JobInput,
  type ProfileOverrides,
  type TriageStatus,
} from './domain/index.ts';
import { fetchSeekSearchItems, lookupJobMetadata } from './services/seek.ts';
import { compileEffortPdf } from './services/typst.ts';

const ALLOWED_EVIDENCE_EXTS = new Set(['.pdf', '.docx', '.rtf', '.jpg', '.jpeg', '.png', '.doc']);
const ALLOWED_TRIAGE = new Set<TriageStatus>(['Todo', 'Saved', 'Skip']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EFFORT_PDF_RE = /^job-search-effort-[a-zA-Z0-9._-]+\.pdf$/;

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.rtf': 'application/rtf',
};

function parseBoolParam(val: string | undefined): boolean | null {
  if (val === undefined || val === '') return null;
  if (val === 'true' || val === '1') return true;
  if (val === 'false' || val === '0') return false;
  return null;
}

function sanitizeEvidenceExtAndSlug(rawFilename: string): { ext: string; slug: string } {
  const trimmed = (rawFilename || '').trim();
  if (!trimmed || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..') || trimmed.includes('\0')) {
    throw new HttpApiError(400, 'INVALID_FILENAME', 'Invalid evidence filename');
  }
  const ext = extname(trimmed).toLowerCase();
  if (!ALLOWED_EVIDENCE_EXTS.has(ext)) {
    throw new HttpApiError(400, 'UNSUPPORTED_FILE_TYPE', `Unsupported evidence extension: ${ext || '(none)'}`);
  }
  const base = trimmed.slice(0, trimmed.length - ext.length);
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'evidence';
  return { ext, slug };
}

function validateEvidenceDownloadFilename(filename: string): string {
  const trimmed = (filename || '').trim();
  if (!trimmed || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..') || trimmed.includes('\0')) {
    throw new HttpApiError(400, 'INVALID_FILENAME', 'Invalid evidence filename');
  }
  const ext = extname(trimmed).toLowerCase();
  if (!ALLOWED_EVIDENCE_EXTS.has(ext)) {
    throw new HttpApiError(400, 'UNSUPPORTED_FILE_TYPE', 'Disallowed evidence file extension');
  }
  return ext;
}

class HttpApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function sortJobs(jobs: CatalogJob[], sortBy: string): CatalogJob[] {
  const copy = [...jobs];
  switch (sortBy) {
    case 'fit':
      copy.sort((a, b) => b.fitScore - a.fitScore || b.rating - a.rating || b.locScore - a.locScore);
      break;
    case 'loc':
      copy.sort((a, b) => b.locScore - a.locScore || b.rating - a.rating || b.fitScore - a.fitScore);
      break;
    case 'closes':
      copy.sort((a, b) => {
        const ac = a.closes || '9999-12-31';
        const bc = b.closes || '9999-12-31';
        if (ac !== bc) return ac < bc ? -1 : 1;
        return b.rating - a.rating;
      });
      break;
    case 'posted':
      copy.sort((a, b) => {
        if (a.posted !== b.posted) return b.posted > a.posted ? 1 : -1;
        return b.rating - a.rating;
      });
      break;
    case 'rating':
    default:
      break;
  }
  return copy;
}

function resolveResumeFile(profile: CompiledProfile, profileDir: string | null, dataDir: string, filename: string): string | null {
  if (!profile.resumes.some((r) => r.file === filename)) return null;
  if (profileDir) {
    const pDir = resolve(profileDir, 'resumes');
    const pFile = resolve(pDir, filename);
    if (pFile.startsWith(`${pDir}/`) && existsSync(pFile)) return pFile;
  }
  const dDir = resolve(dataDir, 'resumes');
  const dFile = resolve(dDir, filename);
  if (dFile.startsWith(`${dDir}/`) && existsSync(dFile)) return dFile;
  return null;
}

function listResumeMeta(profile: CompiledProfile, profileDir: string | null, dataDir: string) {
  return profile.resumes.map((r) => {
    const filePath = resolveResumeFile(profile, profileDir, dataDir, r.file);
    if (filePath) {
      const st = statSync(filePath);
      return {
        key: r.key,
        file: r.file,
        subtitle: r.subtitle,
        href: `/api/resumes/${r.file}`,
        exists: true,
        updatedAt: st.mtime.toISOString(),
        sizeBytes: st.size,
      };
    }
    return {
      key: r.key,
      file: r.file,
      subtitle: r.subtitle,
      href: `/api/resumes/${r.file}`,
      exists: false,
      updatedAt: null,
      sizeBytes: 0,
    };
  });
}

async function storeEvidenceFiles(
  repo: WorkbenchRepository,
  dataDir: string,
  appId: number,
  files: File[],
): Promise<EvidenceRecord[]> {
  if (files.length === 0) {
    throw new HttpApiError(400, 'EMPTY_UPLOAD', 'At least one evidence file is required');
  }

  const prepared: Array<{ ext: string; slug: string; bytes: Uint8Array; sha256: string; mimeType: string }> = [];
  for (const file of files) {
    if (file.size > MAX_WORKFORCE_BYTES) {
      throw new HttpApiError(413, 'FILE_TOO_LARGE', `Evidence file exceeds 3 MiB limit (${file.size} bytes)`);
    }
    const { ext, slug } = sanitizeEvidenceExtAndSlug(file.name);
    if (file.size <= 0) {
      throw new HttpApiError(400, 'EMPTY_FILE', `Evidence file "${file.name}" is empty`);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength > MAX_WORKFORCE_BYTES) {
      throw new HttpApiError(413, 'FILE_TOO_LARGE', 'Evidence file exceeds 3 MiB limit');
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const mimeType = file.type || MIME_BY_EXT[ext] || 'application/octet-stream';
    prepared.push({ ext, slug, bytes, sha256, mimeType });
  }

  const appEvDir = resolve(dataDir, 'evidence', String(appId));
  mkdirSync(appEvDir, { recursive: true });

  let seq = repo.countEvidenceForApp(appId);
  const saved: EvidenceRecord[] = [];
  for (const item of prepared) {
    seq += 1;
    let candidate = `${String(seq).padStart(2, '0')}-${item.slug}${item.ext}`;
    while (repo.evidenceFilenameExists(appId, candidate) || existsSync(join(appEvDir, candidate))) {
      seq += 1;
      candidate = `${String(seq).padStart(2, '0')}-${item.slug}${item.ext}`;
    }
    const destPath = resolve(appEvDir, candidate);
    if (!destPath.startsWith(`${appEvDir}/`)) {
      throw new HttpApiError(400, 'INVALID_FILENAME', 'Path traversal rejected');
    }
    writeFileSync(destPath, item.bytes);
    saved.push(
      repo.insertEvidenceFile({
        applicationId: appId,
        filename: candidate,
        storageRelPath: `${appId}/${candidate}`,
        mimeType: item.mimeType,
        sizeBytes: item.bytes.byteLength,
        sha256: item.sha256,
      }),
    );
  }
  return saved;
}

export function createWorkbenchApp(repo: WorkbenchRepository, config: WorkbenchConfig): Hono {
  const app = new Hono();
  let scrapeRunning = false;

  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (!origin) return '*';
        if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin)) {
          return origin;
        }
        return undefined;
      },
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
    }),
  );

  app.onError((err, c) => {
    if (err instanceof HttpApiError) {
      return c.json({ error: err.message, code: err.code }, err.status as 400);
    }
    return c.json({ error: err.message || 'Internal Server Error', code: 'INTERNAL_ERROR' }, 500);
  });

  app.get('/health/live', (c) => c.json({ status: 'UP' }));

  app.get('/health/ready', (c) => {
    try {
      repo.ping();
      return c.json({ status: 'UP', db: 'ok', runtime: config.runtimeName });
    } catch (err) {
      return c.json({ error: (err as Error).message, code: 'DB_NOT_READY' }, 503);
    }
  });

  app.get('/api/jobs', (c) => {
    const todayIso = effectiveTodayIso(config);
    const catalog = repo.loadActiveCatalog(todayIso);

    const sector = c.req.query('sector');
    const hills = parseBoolParam(c.req.query('hills'));
    const metroCbd = parseBoolParam(c.req.query('metroCbd'));
    const fresh = parseBoolParam(c.req.query('fresh'));
    const urgent = parseBoolParam(c.req.query('urgent'));
    const triage = c.req.query('triage');
    const portal = c.req.query('portal');
    const search = (c.req.query('search') || '').trim().toLowerCase();
    const sortBy = c.req.query('sort') || 'rating';
    const offsetRaw = Number.parseInt(c.req.query('offset') || '0', 10);
    const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;
    const limitParam = c.req.query('limit');
    const limit = limitParam ? Number.parseInt(limitParam, 10) : catalog.jobs.length;

    let filtered = catalog.jobs.filter((j) => {
      if (sector && j.sector !== sector) return false;
      if (hills !== null && j.hills !== hills) return false;
      if (metroCbd !== null && j.metroCbd !== metroCbd) return false;
      if (fresh !== null && j.fresh !== fresh) return false;
      if (urgent !== null && j.urgent !== urgent) return false;
      if (triage && j.triageStatus !== triage) return false;
      if (portal) {
        const pLower = portal.toLowerCase();
        if (!j.links.some((l) => l.portal.toLowerCase() === pLower)) return false;
      }
      if (search) {
        const hay = `${j.company} ${j.role} ${j.location} ${j.note}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    filtered = sortJobs(filtered, sortBy);
    const effectiveLimit = Number.isFinite(limit) && limit >= 1 ? Math.min(limit, 5000) : filtered.length;
    const sliced = filtered.slice(offset, offset + effectiveLimit);

    return c.json({
      generatedAt: new Date().toISOString(),
      counts: catalog.counts,
      jobs: sliced,
      monthApplied: catalog.monthApplied,
      resumes: listResumeMeta(config.profile, config.profileDir, config.dataDir),
    });
  });

  app.post('/api/jobs/score', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { todayIso?: string; jobs?: unknown[] } | null;
    if (!body || !Array.isArray(body.jobs)) {
      throw new HttpApiError(400, 'INVALID_SCORE_REQUEST', 'Body must contain a jobs array');
    }
    const todayIso = effectiveTodayIso(config, body.todayIso);
    const scored = body.jobs.map((raw) => {
      const item = (raw ?? {}) as Record<string, unknown>;
      if (!item.url || !item.company || !item.role) {
        throw new HttpApiError(400, 'INVALID_SCORE_REQUEST', 'Each job item requires url, company, and role');
      }
      const input: JobInput = {
        url: String(item.url),
        portal: item.portal ? String(item.portal) : 'Other',
        seekId: item.seekId ? String(item.seekId) : null,
        company: String(item.company),
        role: String(item.role),
        location: item.location ? String(item.location) : config.profile.location.defaultLocation,
        workType: item.workType ? String(item.workType) : 'Not specified',
        posted: item.posted ? String(item.posted) : '',
        closes: item.closes ? String(item.closes) : '',
        rawMeta: item.rawMeta ? String(item.rawMeta) : '',
      };
      const jdInfo = item.intel as JdIntel | undefined;
      return classifyAndScore(input, todayIso, jdInfo, config.profile);
    });
    return c.json({ scored });
  });

  app.post('/api/jobs/lookup', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { url?: string } | null;
    const rawUrl = body?.url ?? '';
    try {
      validateHttpUrl(rawUrl);
    } catch (err) {
      throw new HttpApiError(400, 'INVALID_URL', (err as Error).message);
    }
    const result = await lookupJobMetadata(rawUrl, config.seekBaseUrl);
    return c.json(result);
  });

  app.post('/api/jobs/add', async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const rawUrl = String(body?.url ?? '').trim();
    const company = String(body?.company ?? '').trim();
    const role = String(body?.role ?? '').trim();
    if (!rawUrl || !company || !role) {
      throw new HttpApiError(400, 'MISSING_FIELDS', 'url, company, and role are required');
    }
    try {
      validateHttpUrl(rawUrl);
    } catch (err) {
      throw new HttpApiError(400, 'INVALID_URL', (err as Error).message);
    }

    const norm = normalizeSeekUrl(rawUrl);
    const dupId = repo.findDuplicateJobId(norm.url, norm.portal, norm.seekId);
    if (dupId) {
      return c.json(
        {
          error: `Job already exists in workbench (${dupId})`,
          code: 'DUPLICATE_JOB',
          existingJobId: dupId,
        },
        409,
      );
    }

    const todayIso = effectiveTodayIso(config);
    const created = repo.insertJob(
      {
        url: rawUrl,
        canonicalUrl: norm.url,
        portal: norm.portal,
        linkLabel: norm.label,
        externalId: norm.seekId,
        company,
        role,
        location: String(body?.location ?? config.profile.location.defaultLocation).trim() || config.profile.location.defaultLocation,
        workType: String(body?.workType ?? 'Not specified').trim() || 'Not specified',
        postedDate: String(body?.postedDate ?? '').trim(),
        closesDate: String(body?.closesDate ?? '').trim(),
        rawMeta: String(body?.rawMeta ?? '').trim(),
        intel: body?.intel as JdIntel | undefined,
      },
      todayIso,
    );
    return c.json(created, 201);
  });

  app.post('/api/jobs/scrape', async (c) => {
    if (scrapeRunning) {
      return c.json({ error: 'Scrape already in progress', code: 'SCRAPE_IN_PROGRESS' }, 409);
    }
    scrapeRunning = true;
    let runId = 0;
    try {
      const body = (await c.req.json().catch(() => ({}))) as {
        sinceDays?: number;
        dryRun?: boolean;
        company?: string;
      };
      const sinceDays = Math.min(90, Math.max(1, Number(body?.sinceDays ?? 14)));
      const dryRun = Boolean(body?.dryRun ?? false);
      const portal = String(body?.company || 'SEEK');

      const run = repo.createScrapeRun(portal, sinceDays, dryRun);
      runId = run.runId;

      const items = await fetchSeekSearchItems(config.seekBaseUrl, sinceDays);
      const counts = repo.applyScrapeItems(items, dryRun, effectiveTodayIso(config));
      const receipt = repo.finishScrapeRun(
        runId,
        'succeeded',
        counts.fetchedCount,
        counts.addedCount,
        counts.duplicateCount,
      );
      return c.json(receipt);
    } catch (err) {
      const msg = (err as Error).message || 'Scrape failed';
      const isTimeout = err instanceof DOMException && err.name === 'TimeoutError';
      if (runId > 0) {
        repo.finishScrapeRun(runId, isTimeout ? 'timeout' : 'failed', 0, 0, 0, msg);
      }
      if (isTimeout) {
        return c.json({ error: msg, code: 'UPSTREAM_TIMEOUT' }, 504);
      }
      throw new HttpApiError(500, 'SCRAPE_FAILED', msg);
    } finally {
      scrapeRunning = false;
    }
  });

  app.patch('/api/jobs/:id/triage', async (c) => {
    const jobId = c.req.param('id');
    const body = (await c.req.json().catch(() => null)) as { triageStatus?: string } | null;
    const status = body?.triageStatus as TriageStatus | undefined;
    if (!status || !ALLOWED_TRIAGE.has(status)) {
      throw new HttpApiError(400, 'INVALID_TRIAGE_STATUS', 'triageStatus must be Todo, Saved, or Skip');
    }
    const updated = repo.updateTriage(jobId, status);
    if (!updated) {
      throw new HttpApiError(404, 'JOB_NOT_FOUND', `Job not found: ${jobId}`);
    }
    return c.json(updated);
  });

  app.get('/api/state', (c) => c.json(repo.getNonTodoStates()));

  app.post('/api/state', async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      throw new HttpApiError(400, 'INVALID_STATE_PAYLOAD', 'Request body must be JSON object');
    }

    const toUpdate: Record<string, TriageStatus> = {};
    if (typeof body.id === 'string' && typeof body.status === 'string') {
      if (!ALLOWED_TRIAGE.has(body.status as TriageStatus)) {
        throw new HttpApiError(400, 'INVALID_TRIAGE_STATUS', `Invalid triage status: ${body.status}`);
      }
      toUpdate[body.id] = body.status as TriageStatus;
    } else {
      const sourceMap =
        body.statuses && typeof body.statuses === 'object'
          ? (body.statuses as Record<string, unknown>)
          : body;
      for (const [k, v] of Object.entries(sourceMap)) {
        if (typeof v !== 'string' || !ALLOWED_TRIAGE.has(v as TriageStatus)) {
          throw new HttpApiError(400, 'INVALID_TRIAGE_STATUS', `Invalid triage status for ${k}`);
        }
        toUpdate[k] = v as TriageStatus;
      }
    }

    const updated = repo.updateStatesBatch(toUpdate);
    return c.json({ updated });
  });

  app.put('/api/jobs/:id/intel', async (c) => {
    const jobId = c.req.param('id');
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      throw new HttpApiError(400, 'INVALID_INTEL_PAYLOAD', 'Request body must be JSON object');
    }
    const intel: JdIntel = {
      salaryLabel: body.salaryLabel ? String(body.salaryLabel) : '',
      teaser: body.teaser ? String(body.teaser) : '',
      bulletPoints: Array.isArray(body.bulletPoints) ? body.bulletPoints.map(String) : [],
      classification: body.classification ? String(body.classification) : '',
      subclassification: body.subclassification ? String(body.subclassification) : '',
      workArrangement: body.workArrangement ? String(body.workArrangement) : '',
      locationLabel: body.locationLabel ? String(body.locationLabel) : '',
      resolvedLocation:
        body.resolvedLocOvr === null || body.resolvedLocOvr === undefined ? null : String(body.resolvedLocOvr),
      fitScore: body.fitScoreOvr === null || body.fitScoreOvr === undefined ? null : Number(body.fitScoreOvr),
      ofertaScore: body.ofertaScore === null || body.ofertaScore === undefined ? null : Number(body.ofertaScore),
      jdSummary: body.jdSummary ? String(body.jdSummary) : '',
      closed: Boolean(body.closed),
      licenceRisk:
        body.licenceRiskOvr === null || body.licenceRiskOvr === undefined ? null : Boolean(body.licenceRiskOvr),
      source: body.source ? String(body.source) : 'workbench',
    };
    const updated = repo.upsertIntel(jobId, intel, effectiveTodayIso(config));
    if (!updated) {
      throw new HttpApiError(404, 'JOB_NOT_FOUND', `Job not found: ${jobId}`);
    }
    return c.json(updated);
  });

  app.post('/api/apply', async (c) => {
    const formData = await c.req.formData();
    const company = String(formData.get('company') ?? '').trim();
    const role = String(formData.get('role') ?? '').trim();
    const via = String(formData.get('via') ?? '').trim();
    const appliedDate = String(formData.get('appliedDate') ?? '').trim();

    if (!company || !role || !via || !ISO_DATE_RE.test(appliedDate)) {
      throw new HttpApiError(400, 'INVALID_APPLICATION', 'company, role, via, and ISO appliedDate are required');
    }

    const rawEvidence = formData.getAll('evidence').filter((v): v is File => v instanceof File && v.name.length > 0);
    // Validate files BEFORE inserting application row so invalid/oversized upload stays atomic
    for (const file of rawEvidence) {
      if (file.size > MAX_WORKFORCE_BYTES) {
        throw new HttpApiError(413, 'FILE_TOO_LARGE', `Evidence file exceeds 3 MiB limit (${file.size} bytes)`);
      }
      sanitizeEvidenceExtAndSlug(file.name);
      if (file.size <= 0) {
        throw new HttpApiError(400, 'EMPTY_FILE', `Evidence file "${file.name}" is empty`);
      }
    }

    const jobIdRaw = String(formData.get('jobId') ?? '').trim();
    const appId = repo.createApplication({
      jobId: jobIdRaw || null,
      appliedDate,
      company,
      role,
      scoreLabel: String(formData.get('scoreLabel') ?? '').trim(),
      status: String(formData.get('status') ?? 'Applied').trim() || 'Applied',
      via,
      url: String(formData.get('url') ?? '').trim(),
      notes: String(formData.get('notes') ?? '').trim(),
    });

    if (rawEvidence.length > 0) {
      await storeEvidenceFiles(repo, config.dataDir, appId, rawEvidence);
    }

    const created = repo.getApplicationRecord(appId)!;
    return c.json(created, 201);
  });

  app.post('/api/applications/:id/evidence', async (c) => {
    const appId = Number.parseInt(c.req.param('id'), 10);
    if (!Number.isInteger(appId) || appId < 1) {
      throw new HttpApiError(400, 'INVALID_APPLICATION_ID', 'Application ID must be positive integer');
    }
    if (!repo.applicationExists(appId)) {
      throw new HttpApiError(404, 'APPLICATION_NOT_FOUND', `Application not found: ${appId}`);
    }
    const formData = await c.req.formData();
    const files = formData.getAll('files').filter((v): v is File => v instanceof File && v.name.length > 0);
    const saved = await storeEvidenceFiles(repo, config.dataDir, appId, files);
    return c.json({ applicationId: appId, files: saved }, 201);
  });

  app.get('/api/applications/:id/evidence/:filename', (c) => {
    const appId = Number.parseInt(c.req.param('id'), 10);
    if (!Number.isInteger(appId) || appId < 1) {
      throw new HttpApiError(400, 'INVALID_APPLICATION_ID', 'Invalid application ID');
    }
    const filename = c.req.param('filename');
    const ext = validateEvidenceDownloadFilename(filename);

    const appDir = resolve(config.dataDir, 'evidence', String(appId));
    const filePath = resolve(appDir, filename);
    if (!filePath.startsWith(`${appDir}/`) || !existsSync(filePath)) {
      throw new HttpApiError(404, 'EVIDENCE_NOT_FOUND', 'Evidence file not found');
    }
    const bytes = readFileSync(filePath);
    return c.body(bytes, 200, {
      'content-type': MIME_BY_EXT[ext] || 'application/octet-stream',
      'content-disposition': `inline; filename="${filename}"`,
    });
  });

  function resolveEffortWindow(fromParam?: string, toParam?: string) {
    const todayIso = effectiveTodayIso(config);
    const defaults = defaultMonthPeriod(todayIso);
    const from = (fromParam || defaults.from).trim();
    const to = (toParam || defaults.to).trim();
    if (!ISO_DATE_RE.test(from) || !ISO_DATE_RE.test(to) || from > to) {
      throw new HttpApiError(400, 'INVALID_DATE_RANGE', 'from and to must be valid ISO dates with from <= to');
    }
    return { from, to, todayIso };
  }

  app.get('/api/effort', (c) => {
    const { from, to, todayIso } = resolveEffortWindow(c.req.query('from'), c.req.query('to'));
    const report = repo.buildEffortReport(from, to, todayIso);
    return c.json({
      from: report.from,
      to: report.to,
      generatedOn: report.generatedOn,
      total: report.total,
      withEvidence: report.withEvidence,
      missingEvidence: report.missingEvidence,
      rows: report.rows.map((r) => ({
        num: r.num,
        date: r.date,
        dateBasis: r.dateBasis,
        company: r.company,
        role: r.role,
        status: r.status,
        via: r.via,
        reference: r.reference,
        url: r.url,
        evidence: {
          state: r.evidenceFiles.length > 0 ? 'present' : 'missing',
          files: r.evidenceFiles,
        },
        evidenceLinks: r.evidenceFiles.map((f) => ({
          file: f,
          href: `/api/applications/${r.num}/evidence/${encodeURIComponent(f)}`,
        })),
      })),
    });
  });

  let cachedOverrides: ProfileOverrides | null = null;

  function effectiveOverrides(): ProfileOverrides {
    if (cachedOverrides === null) {
      cachedOverrides = repo.getProfileOverrides();
    }
    return cachedOverrides;
  }

  function normNullable(v: unknown): string | null {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    return s.length > 0 ? s : null;
  }

  function buildProfileResponse() {
    const p = config.profile;
    const ovr = effectiveOverrides();
    const effName = ovr.candidateName || p.candidate.fullName;
    const baseContact = formatCandidateContact(p.candidate);
    const effContact = ovr.candidateContact || baseContact;
    return {
      profileId: p.profileId,
      candidate: {
        ...p.candidate,
        fullName: effName,
        location: effContact || p.candidate.location,
        shortLocation: ovr.candidateContact || p.candidate.shortLocation,
      },
      locationLabels: {
        defaultLocation: p.location.defaultLocation,
        homeLabel: ovr.homeLabel || p.location.homeLabel,
        metroLabel: ovr.metroLabel || p.location.metroLabel,
      },
      resumes: listResumeMeta(p, config.profileDir, config.dataDir),
      reportPreset: {
        ...p.reportPreset,
        heading: ovr.reportHeading || p.reportPreset.heading,
        footerLabel: ovr.reportFooter || p.reportPreset.footerLabel,
      },
      portal: p.portal,
      quickApply: p.quickApply,
      overrides: ovr,
    };
  }

  app.get('/api/profile', (c) => {
    return c.json(buildProfileResponse());
  });

  app.put('/api/profile/settings', async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpApiError(400, 'INVALID_SETTINGS', 'JSON object body required');
    }
    cachedOverrides = repo.upsertProfileOverrides({
      candidateName: normNullable(body.candidateName),
      candidateContact: normNullable(body.candidateContact),
      homeLabel: normNullable(body.homeLabel),
      metroLabel: normNullable(body.metroLabel),
      reportHeading: normNullable(body.reportHeading),
      reportFooter: normNullable(body.reportFooter),
    });
    return c.json(buildProfileResponse());
  });

  app.post('/api/effort-pdf', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      from?: string;
      to?: string;
      listOnly?: boolean;
    };
    const { from, to, todayIso } = resolveEffortWindow(body?.from, body?.to);
    const report = repo.buildEffortReport(from, to, todayIso);
    const p = config.profile;
    const ovr = effectiveOverrides();
    const effName = ovr.candidateName || p.candidate.fullName;
    const effContact = ovr.candidateContact || formatCandidateContact(p.candidate);
    const effPreset = {
      ...p.reportPreset,
      heading: ovr.reportHeading || p.reportPreset.heading,
      footerLabel: ovr.reportFooter || p.reportPreset.footerLabel,
    };
    const pdf = compileEffortPdf(report, config.dataDir, Boolean(body?.listOnly), effName, effContact, effPreset);
    return c.json(pdf);
  });

  app.get('/api/effort-pdf/:filename', (c) => {
    const filename = c.req.param('filename');
    if (!EFFORT_PDF_RE.test(filename)) {
      throw new HttpApiError(404, 'PDF_NOT_FOUND', 'Effort PDF not found');
    }
    const outDir = resolve(config.dataDir, 'output/workforce-australia');
    const filePath = resolve(outDir, filename);
    if (!filePath.startsWith(`${outDir}/`) || !existsSync(filePath)) {
      throw new HttpApiError(404, 'PDF_NOT_FOUND', 'Effort PDF not found');
    }
    const bytes = readFileSync(filePath);
    return c.body(bytes, 200, {
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="${filename}"`,
    });
  });

  app.get('/api/resumes/:filename', (c) => {
    const filename = c.req.param('filename');
    const filePath = resolveResumeFile(config.profile, config.profileDir, config.dataDir, filename);
    if (!filePath) {
      throw new HttpApiError(404, 'RESUME_NOT_FOUND', 'Resume PDF not found');
    }
    const bytes = readFileSync(filePath);
    return c.body(bytes, 200, {
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="${filename}"`,
    });
  });

  app.get('/api/export/tracker.md', (c) => {
    const md = toTrackerMarkdown(repo.getTrackerRowsForExport());
    return c.body(md, 200, { 'content-type': 'text/markdown; charset=utf-8' });
  });

  app.get('/api/export/jobs.csv', (c) => {
    const catalog = repo.loadActiveCatalog(effectiveTodayIso(config));
    const csv = toJobsCsv(catalog.jobs);
    return c.body(csv, 200, { 'content-type': 'text/csv; charset=utf-8' });
  });

  return app;
}
