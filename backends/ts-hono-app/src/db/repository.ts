import type { DbAdapter } from './adapter.ts';
import {
  classifyAndScore,
  compareCatalogJobs,
  defaultExampleProfile,
  EMPTY_PROFILE_OVERRIDES,
  extractWfaId,
  makeJobId,
  normalizeSeekUrl,
  normKey,
  parseSeekApiItem,
  stripQueryAndTrailingSlash,
  stripTrailingSlash,
  type CatalogCounts,
  type CatalogJob,
  type CompiledProfile,
  type EffortReportInput,
  type EffortRowInput,
  type JdIntel,
  type JobInput,
  type JobLink,
  type ProfileOverrides,
  type SeekJobMetadata,
  type TrackerMatch,
  type TriageStatus,
} from '../domain/index.ts';

export interface EvidenceRecord {
  id: number;
  applicationId: number;
  filename: string;
  storageRelPath: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  href: string;
  createdAt: string;
}

export interface ApplicationRecord {
  id: number;
  jobId: string | null;
  appliedDate: string;
  company: string;
  role: string;
  scoreLabel: string;
  status: string;
  via: string;
  url: string;
  notes: string;
  pdfStatus: string;
  reportRef: string;
  evidence: EvidenceRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface AddJobInputPayload {
  url: string;
  canonicalUrl: string;
  portal: string;
  linkLabel: string;
  externalId: string | null;
  company: string;
  role: string;
  location: string;
  workType: string;
  postedDate: string;
  closesDate: string;
  rawMeta: string;
  intel?: JdIntel;
}

export interface ScrapeRunRow {
  runId: number;
  portal: string;
  sinceDays: number;
  dryRun: boolean;
  status: 'running' | 'succeeded' | 'failed' | 'timeout';
  fetchedCount: number;
  addedCount: number;
  duplicateCount: number;
  errorMessage: string;
  startedAt: string;
  finishedAt: string | null;
}

function parseBulletPointsJson(raw: unknown): string[] {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((v) => String(v)) : [];
  } catch {
    return [];
  }
}

function rowToIntel(row: Record<string, unknown>): JdIntel {
  return {
    salaryLabel: String(row.salary_label ?? ''),
    teaser: String(row.teaser ?? ''),
    bulletPoints: parseBulletPointsJson(row.bullet_points_json),
    classification: String(row.classification ?? ''),
    subclassification: String(row.subclassification ?? ''),
    workArrangement: String(row.work_arrangement ?? ''),
    locationLabel: String(row.location_label ?? ''),
    resolvedLocation: row.resolved_loc_ovr === null || row.resolved_loc_ovr === undefined ? null : String(row.resolved_loc_ovr),
    fitScore: row.fit_score_ovr === null || row.fit_score_ovr === undefined ? null : Number(row.fit_score_ovr),
    ofertaScore: row.oferta_score === null || row.oferta_score === undefined ? null : Number(row.oferta_score),
    jdSummary: String(row.jd_summary ?? ''),
    closed: Number(row.closed ?? 0) === 1,
    licenceRisk:
      row.licence_risk_ovr === null || row.licence_risk_ovr === undefined ? null : Number(row.licence_risk_ovr) === 1,
    source: String(row.source ?? ''),
  };
}

function extractRef(notes: string, reportRef: string): string {
  const m = /\bRef:\s*([A-Za-z0-9._-]+)/i.exec(notes);
  if (m) return m[1];
  return reportRef.trim();
}

export class WorkbenchRepository {
  private readonly db: DbAdapter;
  private readonly profile: CompiledProfile;

  constructor(db: DbAdapter, profile: CompiledProfile = defaultExampleProfile()) {
    this.db = db;
    this.profile = profile;
  }

  ping(): void {
    this.db.prepare('SELECT 1 AS ok').get();
  }

  loadActiveCatalog(todayIso: string): { counts: CatalogCounts; jobs: CatalogJob[]; monthApplied: number } {
    const jobRows = this.db
      .prepare(
        `SELECT j.*,
                i.salary_label, i.teaser, i.bullet_points_json, i.classification,
                i.subclassification, i.work_arrangement, i.location_label,
                i.resolved_loc_ovr, i.fit_score_ovr, i.oferta_score,
                i.jd_summary, i.closed, i.licence_risk_ovr, i.source AS intel_source
         FROM jobs j
         LEFT JOIN job_intel i ON i.job_id = j.id
         WHERE COALESCE(i.closed, 0) = 0`,
      )
      .all();

    const linkRows = this.db.prepare('SELECT job_id, label, portal, url FROM job_links ORDER BY id ASC').all();
    const linksByJob = new Map<string, JobLink[]>();
    for (const lr of linkRows) {
      const jid = String(lr.job_id);
      let list = linksByJob.get(jid);
      if (!list) {
        list = [];
        linksByJob.set(jid, list);
      }
      list.push({ label: String(lr.label), portal: String(lr.portal), url: String(lr.url) });
    }

    const appRows = this.db
      .prepare('SELECT id, job_id, company, role, score_label, status, url, applied_date FROM applications ORDER BY id DESC')
      .all();
    const appByJobId = new Map<string, TrackerMatch>();
    const appByUrl = new Map<string, TrackerMatch>();
    const appBySeek = new Map<string, TrackerMatch>();
    const appByWfa = new Map<string, TrackerMatch>();
    const appByCr = new Map<string, TrackerMatch>();
    const monthPrefix = todayIso.slice(0, 7);
    let monthApplied = 0;

    for (const ar of appRows) {
      if (String(ar.applied_date ?? '').startsWith(monthPrefix)) {
        monthApplied += 1;
      }
      const tm: TrackerMatch = {
        num: Number(ar.id),
        company: String(ar.company ?? ''),
        role: String(ar.role ?? ''),
        score: String(ar.score_label ?? ''),
        status: String(ar.status ?? ''),
        url: String(ar.url ?? ''),
      };
      if (ar.job_id && !appByJobId.has(String(ar.job_id))) {
        appByJobId.set(String(ar.job_id), tm);
      }
      if (tm.url) {
        const s1 = stripTrailingSlash(tm.url);
        const s2 = stripQueryAndTrailingSlash(tm.url);
        if (!appByUrl.has(s1)) appByUrl.set(s1, tm);
        if (!appByUrl.has(s2)) appByUrl.set(s2, tm);
        const norm = normalizeSeekUrl(tm.url);
        if (norm.seekId && !appBySeek.has(norm.seekId)) appBySeek.set(norm.seekId, tm);
        const wfa = extractWfaId(tm.url);
        if (wfa && !appByWfa.has(wfa)) appByWfa.set(wfa, tm);
      }
      const crKey = normKey(tm.company, tm.role);
      if (!appByCr.has(crKey)) appByCr.set(crKey, tm);
    }

    const jobs: CatalogJob[] = [];
    const counts: CatalogCounts = {
      total: 0,
      fresh: 0,
      tech: 0,
      officeAdmin: 0,
      retail: 0,
      other: 0,
      hills: 0,
      metroCbd: 0,
      urgent: 0,
    };

    for (const jr of jobRows) {
      const id = String(jr.id);
      const portal = String(jr.portal ?? 'Other');
      const externalId = jr.external_id === null || jr.external_id === undefined ? null : String(jr.external_id);
      const canonicalUrl = String(jr.canonical_url);
      const links = linksByJob.get(id) ?? [{ label: portal, portal, url: canonicalUrl }];
      const primaryLink = links[0];

      const input: JobInput = {
        rawUrl: canonicalUrl,
        url: canonicalUrl,
        portal,
        linkLabel: primaryLink.label,
        seekId: portal === 'SEEK' ? externalId : null,
        company: String(jr.company),
        role: String(jr.role),
        location: String(jr.location_raw ?? this.profile.location.defaultLocation),
        workType: String(jr.work_type ?? 'Not specified'),
        posted: String(jr.posted_date ?? ''),
        closes: String(jr.closes_date ?? ''),
        rawMeta: String(jr.raw_meta ?? ''),
        triageStatus: String(jr.triage_status ?? 'Todo') as TriageStatus,
      };

      const hasIntel = jr.intel_source !== null && jr.intel_source !== undefined;
      const jdInfo: JdIntel | undefined = hasIntel ? rowToIntel(jr) : undefined;
      const scored = classifyAndScore(input, todayIso, jdInfo, this.profile);

      const tr =
        appByJobId.get(id) ??
        appByUrl.get(stripTrailingSlash(canonicalUrl)) ??
        appByUrl.get(stripQueryAndTrailingSlash(canonicalUrl)) ??
        (input.seekId ? appBySeek.get(input.seekId) : undefined) ??
        (extractWfaId(canonicalUrl) ? appByWfa.get(extractWfaId(canonicalUrl)!) : undefined) ??
        appByCr.get(normKey(input.company, input.role));

      const rec: CatalogJob = {
        id,
        sector: scored.sector,
        company: input.company,
        role: input.role,
        location: scored.resolvedLocation,
        hills: scored.hills,
        metroCbd: scored.metroCbd,
        workType: input.workType || 'Not specified',
        salary: scored.salary,
        timing: scored.timing,
        posted: input.posted ?? '',
        closes: input.closes ?? '',
        urgent: scored.urgent,
        fresh: scored.fresh,
        locScore: scored.locScore,
        fitScore: scored.fitScore,
        licenceRisk: scored.licenceRisk,
        rating: scored.rating,
        resumeTrack: scored.resumeTrack,
        clMode: scored.clMode,
        note: scored.note,
        triageStatus: input.triageStatus ?? 'Todo',
        trackerNum: tr ? tr.num : null,
        trackerStatus: tr ? tr.status : null,
        links,
      };
      jobs.push(rec);

      counts.total += 1;
      if (rec.fresh) counts.fresh += 1;
      if (rec.sector === 'Tech') counts.tech += 1;
      else if (rec.sector === 'Office Admin') counts.officeAdmin += 1;
      else if (rec.sector === 'Retail') counts.retail += 1;
      else if (rec.sector === 'Other') counts.other += 1;
      if (rec.hills) counts.hills += 1;
      if (rec.metroCbd) counts.metroCbd += 1;
      if (rec.urgent) counts.urgent += 1;
    }

    jobs.sort(compareCatalogJobs);
    return { counts, jobs, monthApplied };
  }

  getJobRecordById(jobId: string, todayIso: string): CatalogJob | null {
    const row = this.db
      .prepare(
        `SELECT j.*,
                i.salary_label, i.teaser, i.bullet_points_json, i.classification,
                i.subclassification, i.work_arrangement, i.location_label,
                i.resolved_loc_ovr, i.fit_score_ovr, i.oferta_score,
                i.jd_summary, i.closed, i.licence_risk_ovr, i.source AS intel_source
         FROM jobs j
         LEFT JOIN job_intel i ON i.job_id = j.id
         WHERE j.id = ?`,
      )
      .get(jobId);
    if (!row) return null;

    const links = this.db
      .prepare('SELECT label, portal, url FROM job_links WHERE job_id = ? ORDER BY id ASC')
      .all(jobId)
      .map((l) => ({ label: String(l.label), portal: String(l.portal), url: String(l.url) }));
    const canonicalUrl = String(row.canonical_url);
    const portal = String(row.portal);
    const effectiveLinks = links.length > 0 ? links : [{ label: portal, portal, url: canonicalUrl }];
    const externalId = row.external_id === null || row.external_id === undefined ? null : String(row.external_id);

    const input: JobInput = {
      rawUrl: canonicalUrl,
      url: canonicalUrl,
      portal,
      linkLabel: effectiveLinks[0].label,
      seekId: portal === 'SEEK' ? externalId : null,
      company: String(row.company),
      role: String(row.role),
      location: String(row.location_raw ?? this.profile.location.defaultLocation),
      workType: String(row.work_type ?? 'Not specified'),
      posted: String(row.posted_date ?? ''),
      closes: String(row.closes_date ?? ''),
      rawMeta: String(row.raw_meta ?? ''),
      triageStatus: String(row.triage_status ?? 'Todo') as TriageStatus,
    };

    const hasIntel = row.intel_source !== null && row.intel_source !== undefined;
    const jdInfo = hasIntel ? rowToIntel(row) : undefined;
    const scored = classifyAndScore(input, todayIso, jdInfo, this.profile);

    const app = this.db
      .prepare('SELECT id, status FROM applications WHERE job_id = ? ORDER BY id DESC LIMIT 1')
      .get(jobId);

    return {
      id: jobId,
      sector: scored.sector,
      company: input.company,
      role: input.role,
      location: scored.resolvedLocation,
      hills: scored.hills,
      metroCbd: scored.metroCbd,
      workType: input.workType || 'Not specified',
      salary: scored.salary,
      timing: scored.timing,
      posted: input.posted ?? '',
      closes: input.closes ?? '',
      urgent: scored.urgent,
      fresh: scored.fresh,
      locScore: scored.locScore,
      fitScore: scored.fitScore,
      licenceRisk: scored.licenceRisk,
      rating: scored.rating,
      resumeTrack: scored.resumeTrack,
      clMode: scored.clMode,
      note: scored.note,
      triageStatus: input.triageStatus ?? 'Todo',
      trackerNum: app ? Number(app.id) : null,
      trackerStatus: app ? String(app.status) : null,
      links: effectiveLinks,
    };
  }

  findDuplicateJobId(canonicalUrl: string, portal: string, externalId: string | null): string | null {
    const byUrl = this.db.prepare('SELECT id FROM jobs WHERE canonical_url = ? LIMIT 1').get(canonicalUrl);
    if (byUrl) return String(byUrl.id);
    if (externalId) {
      const byExt = this.db
        .prepare('SELECT id FROM jobs WHERE portal = ? AND external_id = ? LIMIT 1')
        .get(portal, externalId);
      if (byExt) return String(byExt.id);
    }
    return null;
  }

  insertJob(payload: AddJobInputPayload, todayIso: string): CatalogJob {
    const nowIso = new Date().toISOString();
    const baseId = makeJobId(
      payload.portal === 'SEEK' ? payload.externalId : null,
      payload.portal,
      payload.canonicalUrl,
      payload.company,
      payload.role,
    );

    const existingIdRow = this.db.prepare('SELECT id FROM jobs WHERE id = ?').get(baseId);
    const id = existingIdRow ? `${baseId}-${Date.now().toString(36)}` : baseId;
    const rawMeta =
      payload.rawMeta ||
      `source: ${payload.linkLabel}; ${payload.workType || 'Not specified'}${payload.postedDate ? `; posted: ${payload.postedDate}` : ''}`;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO jobs (
            id, portal, external_id, canonical_url, company, role,
            location_raw, work_type, posted_date, closes_date, raw_meta,
            triage_status, pipeline_stage, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Todo', 'Pending', ?, ?)`,
        )
        .run(
          id,
          payload.portal,
          payload.externalId,
          payload.canonicalUrl,
          payload.company,
          payload.role,
          payload.location || this.profile.location.defaultLocation,
          payload.workType || 'Not specified',
          payload.postedDate || '',
          payload.closesDate || '',
          rawMeta,
          nowIso,
          nowIso,
        );

      this.db
        .prepare('INSERT INTO job_links (job_id, portal, label, url, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, payload.portal, payload.linkLabel || payload.portal, payload.canonicalUrl, nowIso);

      if (payload.intel) {
        this.upsertIntelRow(id, payload.intel, nowIso);
      }
    });

    return this.getJobRecordById(id, todayIso)!;
  }

  upsertIntel(jobId: string, intel: JdIntel, todayIso: string): CatalogJob | null {
    const exists = this.db.prepare('SELECT id FROM jobs WHERE id = ?').get(jobId);
    if (!exists) return null;
    const nowIso = new Date().toISOString();
    this.db.transaction(() => {
      this.upsertIntelRow(jobId, intel, nowIso);
    });
    return this.getJobRecordById(jobId, todayIso);
  }

  private upsertIntelRow(jobId: string, intel: JdIntel, nowIso: string): void {
    this.db
      .prepare(
        `INSERT INTO job_intel (
          job_id, salary_label, teaser, bullet_points_json, classification,
          subclassification, work_arrangement, location_label, resolved_loc_ovr,
          fit_score_ovr, oferta_score, jd_summary, closed, licence_risk_ovr,
          source, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(job_id) DO UPDATE SET
          salary_label = excluded.salary_label,
          teaser = excluded.teaser,
          bullet_points_json = excluded.bullet_points_json,
          classification = excluded.classification,
          subclassification = excluded.subclassification,
          work_arrangement = excluded.work_arrangement,
          location_label = excluded.location_label,
          resolved_loc_ovr = excluded.resolved_loc_ovr,
          fit_score_ovr = excluded.fit_score_ovr,
          oferta_score = excluded.oferta_score,
          jd_summary = excluded.jd_summary,
          closed = excluded.closed,
          licence_risk_ovr = excluded.licence_risk_ovr,
          source = excluded.source,
          updated_at = excluded.updated_at`,
      )
      .run(
        jobId,
        intel.salaryLabel ?? '',
        intel.teaser ?? '',
        JSON.stringify(intel.bulletPoints ?? []),
        intel.classification ?? '',
        intel.subclassification ?? '',
        intel.workArrangement ?? '',
        intel.locationLabel ?? '',
        intel.resolvedLocation ?? null,
        intel.fitScore ?? null,
        intel.ofertaScore ?? null,
        intel.jdSummary ?? '',
        intel.closed ? 1 : 0,
        intel.licenceRisk === null || intel.licenceRisk === undefined ? null : intel.licenceRisk ? 1 : 0,
        intel.source ?? 'workbench',
        nowIso,
      );
  }

  updateTriage(jobId: string, status: TriageStatus): { id: string; triageStatus: TriageStatus; updatedAt: string } | null {
    const updatedAt = new Date().toISOString();
    const res = this.db
      .prepare('UPDATE jobs SET triage_status = ?, updated_at = ? WHERE id = ?')
      .run(status, updatedAt, jobId);
    if (res.changes === 0) return null;
    return { id: jobId, triageStatus: status, updatedAt };
  }

  getNonTodoStates(): Record<string, TriageStatus> {
    const rows = this.db.prepare("SELECT id, triage_status FROM jobs WHERE triage_status != 'Todo'").all();
    const map: Record<string, TriageStatus> = {};
    for (const r of rows) {
      map[String(r.id)] = String(r.triage_status) as TriageStatus;
    }
    return map;
  }

  updateStatesBatch(statuses: Record<string, TriageStatus>): number {
    const updatedAt = new Date().toISOString();
    return this.db.transaction(() => {
      const stmt = this.db.prepare('UPDATE jobs SET triage_status = ?, updated_at = ? WHERE id = ?');
      let updated = 0;
      for (const [id, st] of Object.entries(statuses)) {
        const res = stmt.run(st, updatedAt, id);
        updated += res.changes;
      }
      return updated;
    });
  }

  createScrapeRun(portal: string, sinceDays: number, dryRun: boolean): ScrapeRunRow {
    const startedAt = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO scrape_runs (portal, since_days, dry_run, status, started_at)
         VALUES (?, ?, ?, 'running', ?)`,
      )
      .run(portal, sinceDays, dryRun ? 1 : 0, startedAt);
    return {
      runId: Number(res.lastInsertRowid),
      portal,
      sinceDays,
      dryRun,
      status: 'running',
      fetchedCount: 0,
      addedCount: 0,
      duplicateCount: 0,
      errorMessage: '',
      startedAt,
      finishedAt: null,
    };
  }

  finishScrapeRun(
    runId: number,
    status: 'succeeded' | 'failed' | 'timeout',
    fetchedCount: number,
    addedCount: number,
    duplicateCount: number,
    errorMessage = '',
  ): ScrapeRunRow {
    const finishedAt = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE scrape_runs
         SET status = ?, fetched_count = ?, added_count = ?, duplicate_count = ?, error_message = ?, finished_at = ?
         WHERE id = ?`,
      )
      .run(status, fetchedCount, addedCount, duplicateCount, errorMessage, finishedAt, runId);
    const row = this.db.prepare('SELECT * FROM scrape_runs WHERE id = ?').get(runId)!;
    return {
      runId: Number(row.id),
      portal: String(row.portal),
      sinceDays: Number(row.since_days),
      dryRun: Number(row.dry_run) === 1,
      status: String(row.status) as ScrapeRunRow['status'],
      fetchedCount: Number(row.fetched_count),
      addedCount: Number(row.added_count),
      duplicateCount: Number(row.duplicate_count),
      errorMessage: String(row.error_message ?? ''),
      startedAt: String(row.started_at),
      finishedAt: row.finished_at ? String(row.finished_at) : null,
    };
  }

  applyScrapeItems(items: Array<Record<string, unknown>>, dryRun: boolean, todayIso: string): {
    fetchedCount: number;
    addedCount: number;
    duplicateCount: number;
  } {
    let addedCount = 0;
    let duplicateCount = 0;
    const mappedList: SeekJobMetadata[] = items.map((it) => parseSeekApiItem(it));

    for (const meta of mappedList) {
      if (!meta.seekId || !meta.title) continue;
      const canonicalUrl = `https://www.seek.com.au/job/${meta.seekId}`;
      const existing = this.findDuplicateJobId(canonicalUrl, 'SEEK', meta.seekId);
      if (existing) {
        duplicateCount += 1;
        continue;
      }
      if (!dryRun) {
        this.insertJob(
          {
            url: canonicalUrl,
            canonicalUrl,
            portal: 'SEEK',
            linkLabel: 'SEEK',
            externalId: meta.seekId,
            company: meta.company || 'Unknown',
            role: meta.role,
            location: meta.location || this.profile.location.defaultLocation,
            workType: meta.workType || 'Not specified',
            postedDate: meta.postedDate || todayIso,
            closesDate: '',
            rawMeta: `source: SEEK; ${meta.workType || 'Full time'}${meta.postedDate ? `; posted: ${meta.postedDate}` : ''}`,
            intel: {
              salaryLabel: meta.salaryLabel,
              teaser: meta.teaser,
              bulletPoints: meta.bulletPoints,
              classification: meta.classification,
              subclassification: meta.subclassification,
              workArrangement: meta.workArrangement,
              locationLabel: meta.location,
              source: 'seek-v5-api',
            },
          },
          todayIso,
        );
      }
      addedCount += 1;
    }

    return {
      fetchedCount: mappedList.length,
      addedCount,
      duplicateCount,
    };
  }

  createApplication(params: {
    jobId: string | null;
    appliedDate: string;
    company: string;
    role: string;
    scoreLabel: string;
    status: string;
    via: string;
    url: string;
    notes: string;
  }): number {
    const nowIso = new Date().toISOString();
    return this.db.transaction(() => {
      let resolvedJobId: string | null = null;
      if (params.jobId) {
        const j = this.db.prepare('SELECT id FROM jobs WHERE id = ?').get(params.jobId);
        if (j) resolvedJobId = String(j.id);
      }

      const res = this.db
        .prepare(
          `INSERT INTO applications (
            job_id, applied_date, company, role, score_label, status,
            via, url, notes, pdf_status, report_ref, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '❌', '-', ?, ?)`,
        )
        .run(
          resolvedJobId,
          params.appliedDate,
          params.company,
          params.role,
          params.scoreLabel || '',
          params.status || 'Applied',
          params.via,
          params.url || '',
          params.notes || '',
          nowIso,
          nowIso,
        );
      const appId = Number(res.lastInsertRowid);

      this.db
        .prepare(
          `INSERT INTO status_events (application_id, event_date, from_status, to_status, source, note, created_at)
           VALUES (?, ?, '', ?, 'workbench', 'Logged via workbench API', ?)`,
        )
        .run(appId, params.appliedDate, params.status || 'Applied', nowIso);

      if (resolvedJobId) {
        this.db
          .prepare("UPDATE jobs SET pipeline_stage = 'Processed', updated_at = ? WHERE id = ?")
          .run(nowIso, resolvedJobId);
      }

      return appId;
    });
  }

  applicationExists(appId: number): boolean {
    return Boolean(this.db.prepare('SELECT id FROM applications WHERE id = ?').get(appId));
  }

  countEvidenceForApp(appId: number): number {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM evidence_files WHERE application_id = ?').get(appId);
    return Number(row?.cnt ?? 0);
  }

  evidenceFilenameExists(appId: number, filename: string): boolean {
    return Boolean(
      this.db
        .prepare('SELECT id FROM evidence_files WHERE application_id = ? AND filename = ?')
        .get(appId, filename),
    );
  }

  insertEvidenceFile(params: {
    applicationId: number;
    filename: string;
    storageRelPath: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
  }): EvidenceRecord {
    const createdAt = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO evidence_files (application_id, filename, storage_rel_path, mime_type, size_bytes, sha256, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.applicationId,
        params.filename,
        params.storageRelPath,
        params.mimeType,
        params.sizeBytes,
        params.sha256,
        createdAt,
      );
    return {
      id: Number(res.lastInsertRowid),
      applicationId: params.applicationId,
      filename: params.filename,
      storageRelPath: params.storageRelPath,
      mimeType: params.mimeType,
      sizeBytes: params.sizeBytes,
      sha256: params.sha256,
      href: `/api/applications/${params.applicationId}/evidence/${encodeURIComponent(params.filename)}`,
      createdAt,
    };
  }

  getApplicationRecord(appId: number): ApplicationRecord | null {
    const row = this.db.prepare('SELECT * FROM applications WHERE id = ?').get(appId);
    if (!row) return null;
    const evRows = this.db
      .prepare('SELECT * FROM evidence_files WHERE application_id = ? ORDER BY filename ASC, id ASC')
      .all(appId);
    const evidence: EvidenceRecord[] = evRows.map((er) => ({
      id: Number(er.id),
      applicationId: Number(er.application_id),
      filename: String(er.filename),
      storageRelPath: String(er.storage_rel_path),
      mimeType: String(er.mime_type),
      sizeBytes: Number(er.size_bytes),
      sha256: String(er.sha256),
      href: `/api/applications/${Number(er.application_id)}/evidence/${encodeURIComponent(String(er.filename))}`,
      createdAt: String(er.created_at),
    }));
    return {
      id: Number(row.id),
      jobId: row.job_id === null || row.job_id === undefined ? null : String(row.job_id),
      appliedDate: String(row.applied_date),
      company: String(row.company),
      role: String(row.role),
      scoreLabel: String(row.score_label ?? ''),
      status: String(row.status ?? 'Applied'),
      via: String(row.via ?? ''),
      url: String(row.url ?? ''),
      notes: String(row.notes ?? ''),
      pdfStatus: String(row.pdf_status ?? ''),
      reportRef: String(row.report_ref ?? ''),
      evidence,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  buildEffortReport(from: string, to: string, generatedOn: string): EffortReportInput {
    const appRows = this.db
      .prepare(
        `SELECT a.*,
                (SELECT se.event_date FROM status_events se WHERE se.application_id = a.id ORDER BY se.event_date ASC, se.id ASC LIMIT 1) AS first_event_date
         FROM applications a
         ORDER BY a.id ASC`,
      )
      .all();

    const evRows = this.db
      .prepare('SELECT application_id, filename FROM evidence_files ORDER BY filename ASC, id ASC')
      .all();
    const evMap = new Map<number, string[]>();
    for (const er of evRows) {
      const aid = Number(er.application_id);
      let list = evMap.get(aid);
      if (!list) {
        list = [];
        evMap.set(aid, list);
      }
      list.push(String(er.filename));
    }

    const rows: EffortRowInput[] = [];
    let withEvidence = 0;
    let missingEvidence = 0;

    for (const ar of appRows) {
      const hasEvent = typeof ar.first_event_date === 'string' && ar.first_event_date.length === 10;
      const effDate = hasEvent ? String(ar.first_event_date) : String(ar.applied_date);
      if (effDate < from || effDate > to) continue;

      const appId = Number(ar.id);
      const files = evMap.get(appId) ?? [];
      if (files.length > 0) withEvidence += 1;
      else missingEvidence += 1;

      rows.push({
        num: appId,
        date: effDate,
        dateBasis: hasEvent ? 'status-log' : 'tracker',
        company: String(ar.company),
        role: String(ar.role),
        status: String(ar.status ?? 'Applied'),
        via: String(ar.via ?? ''),
        reference: extractRef(String(ar.notes ?? ''), String(ar.report_ref ?? '')),
        url: String(ar.url ?? ''),
        evidenceFiles: files,
      });
    }

    return {
      from,
      to,
      generatedOn,
      total: rows.length,
      withEvidence,
      missingEvidence,
      rows,
    };
  }

  getTrackerRowsForExport() {
    return this.db
      .prepare('SELECT * FROM applications ORDER BY id ASC')
      .all()
      .map((r) => ({
        num: Number(r.id),
        date: String(r.applied_date ?? ''),
        company: String(r.company ?? ''),
        role: String(r.role ?? ''),
        scoreLabel: String(r.score_label ?? ''),
        status: String(r.status ?? ''),
        pdfStatus: String(r.pdf_status ?? ''),
        reportRef: String(r.report_ref ?? ''),
        notes: String(r.notes ?? ''),
        url: String(r.url ?? ''),
      }));
  }

  getProfileOverrides(): ProfileOverrides {
    const row = this.db
      .prepare(
        'SELECT candidate_name, candidate_contact, home_label, metro_label, report_heading, report_footer, updated_at FROM profile_settings WHERE id = 1',
      )
      .get();
    if (!row) return { ...EMPTY_PROFILE_OVERRIDES };
    return {
      candidateName: row.candidate_name === null || row.candidate_name === undefined ? null : String(row.candidate_name),
      candidateContact: row.candidate_contact === null || row.candidate_contact === undefined ? null : String(row.candidate_contact),
      homeLabel: row.home_label === null || row.home_label === undefined ? null : String(row.home_label),
      metroLabel: row.metro_label === null || row.metro_label === undefined ? null : String(row.metro_label),
      reportHeading: row.report_heading === null || row.report_heading === undefined ? null : String(row.report_heading),
      reportFooter: row.report_footer === null || row.report_footer === undefined ? null : String(row.report_footer),
      updatedAt: row.updated_at === null || row.updated_at === undefined ? null : String(row.updated_at),
    };
  }

  upsertProfileOverrides(input: {
    candidateName: string | null;
    candidateContact: string | null;
    homeLabel: string | null;
    metroLabel: string | null;
    reportHeading: string | null;
    reportFooter: string | null;
  }): ProfileOverrides {
    const updatedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO profile_settings (id, candidate_name, candidate_contact, home_label, metro_label, report_heading, report_footer, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           candidate_name = excluded.candidate_name,
           candidate_contact = excluded.candidate_contact,
           home_label = excluded.home_label,
           metro_label = excluded.metro_label,
           report_heading = excluded.report_heading,
           report_footer = excluded.report_footer,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.candidateName,
        input.candidateContact,
        input.homeLabel,
        input.metroLabel,
        input.reportHeading,
        input.reportFooter,
        updatedAt,
      );
    return { ...input, updatedAt };
  }
}
