import type { components, paths } from './schema.d.ts';

export type { components, paths };

export type Sector = components['schemas']['Sector'];
export type TriageStatus = components['schemas']['TriageStatus'];
export type ResumeTrack = components['schemas']['ResumeTrack'];
export type ClMode = components['schemas']['ClMode'];
export type HealthLiveResponse = components['schemas']['HealthLiveResponse'];
export type HealthReadyResponse = components['schemas']['HealthReadyResponse'];
export type ErrorResponse = components['schemas']['ErrorResponse'];
export type DuplicateJobErrorResponse = components['schemas']['DuplicateJobErrorResponse'];
export type JobLink = components['schemas']['JobLink'];
export type JobRecord = components['schemas']['JobRecord'];
export type CatalogCounts = components['schemas']['CatalogCounts'];
export type ResumeFile = components['schemas']['ResumeFile'];
export type JobsCatalogResponse = components['schemas']['JobsCatalogResponse'];
export type JdIntelPayload = components['schemas']['JdIntelPayload'];
export type ScoreJobInput = components['schemas']['ScoreJobInput'];
export type ScoredJobResult = components['schemas']['ScoredJobResult'];
export type ScoreJobsRequest = components['schemas']['ScoreJobsRequest'];
export type ScoreJobsResponse = components['schemas']['ScoreJobsResponse'];
export type LookupJobRequest = components['schemas']['LookupJobRequest'];
export type LookupJobResponse = components['schemas']['LookupJobResponse'];
export type AddJobRequest = components['schemas']['AddJobRequest'];
export type ScrapeJobsRequest = components['schemas']['ScrapeJobsRequest'];
export type ScrapeRunReceipt = components['schemas']['ScrapeRunReceipt'];
export type UpdateTriageRequest = components['schemas']['UpdateTriageRequest'];
export type UpdateTriageResponse = components['schemas']['UpdateTriageResponse'];
export type SingleStateCompatRequest = components['schemas']['SingleStateCompatRequest'];
export type BatchStateCompatRequest = components['schemas']['BatchStateCompatRequest'];
export type StateUpdateResponse = components['schemas']['StateUpdateResponse'];
export type UpsertJobIntelRequest = components['schemas']['UpsertJobIntelRequest'];
export type EvidenceFile = components['schemas']['EvidenceFile'];
export type ApplicationRecord = components['schemas']['ApplicationRecord'];
export type UploadEvidenceResponse = components['schemas']['UploadEvidenceResponse'];
export type EffortEvidenceSummary = components['schemas']['EffortEvidenceSummary'];
export type EffortEvidenceLink = components['schemas']['EffortEvidenceLink'];
export type EffortRow = components['schemas']['EffortRow'];
export type EffortReportResponse = components['schemas']['EffortReportResponse'];
export type CompileEffortPdfRequest = components['schemas']['CompileEffortPdfRequest'];
export type EffortPdfResponse = components['schemas']['EffortPdfResponse'];
export type ProfileCandidate = components['schemas']['ProfileCandidate'];
export type ProfileLocationLabels = components['schemas']['ProfileLocationLabels'];
export type ProfileReportPreset = components['schemas']['ProfileReportPreset'];
export type ProfilePortalConfig = components['schemas']['ProfilePortalConfig'];
export type QuickApplyTemplate = components['schemas']['QuickApplyTemplate'];
export type ProfileQuickApply = components['schemas']['ProfileQuickApply'];
export type ProfileOverrides = components['schemas']['ProfileOverrides'];
export type ProfileResponse = components['schemas']['ProfileResponse'];
export type ProfileSettingsUpdateRequest = components['schemas']['ProfileSettingsUpdateRequest'];

export type JobSort = 'rating' | 'fit' | 'loc' | 'closes' | 'posted';

export type EmailSyncSource = 'gmail' | 'stalwart' | 'all';

export interface EmailSyncUpdate {
  existingId: number;
  company: string;
  role: string;
  fromStatus: string;
  toStatus: string;
  eventDate: string;
  sources: Array<'gmail' | 'stalwart'>;
  subject: string;
}

export interface EmailSyncInsert {
  date: string;
  company: string;
  role: string;
  status: string;
  via: string;
  sources: Array<'gmail' | 'stalwart'>;
  subject: string;
}

export interface EmailSyncPreviewRequest {
  source: EmailSyncSource;
  since?: string;
}

export interface EmailSyncPreviewResponse {
  mode: 'dry-run' | 'apply';
  source: EmailSyncSource;
  dbPath: string;
  scannedMessages: number;
  classifiedEvents: number;
  alreadyTracked: number;
  updates: EmailSyncUpdate[];
  inserts: EmailSyncInsert[];
}

export interface EmailSyncApplyRequest {
  updates: EmailSyncUpdate[];
  inserts: EmailSyncInsert[];
}

export interface EmailSyncApplyResponse {
  appliedUpdates: number;
  appliedInserts: number;
  updatedIds: number[];
  insertedIds: number[];
}

export interface UpdateApplicationStatusRequest {
  status: string;
  note?: string;
}

export interface UpdateApplicationStatusResponse {
  id: number;
  fromStatus: string;
  toStatus: string;
  updatedAt: string;
}

export interface ListJobsParams {
  sector?: Sector;
  hills?: boolean;
  metroCbd?: boolean;
  fresh?: boolean;
  urgent?: boolean;
  triage?: TriageStatus;
  portal?: string;
  search?: string;
  sort?: JobSort;
  limit?: number;
  offset?: number;
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface ApiErrorPayload {
  error: string;
  code: string;
  existingJobId?: string;
  details?: Record<string, unknown>;
}

export class WorkbenchApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly existingJobId?: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.error || `HTTP ${status}`);
    this.name = 'WorkbenchApiError';
    this.status = status;
    this.code = payload.code || 'HTTP_ERROR';
    this.existingJobId = payload.existingJobId;
    this.details = payload.details;
  }
}

export interface ResolveBaseUrlOptions {
  search?: string;
  globalBase?: string;
  envBase?: string;
  fallback?: string;
  origin?: string;
}

const DEV_FRONTEND_PORTS = new Set(['5173', '5174', '5175', '4173', '4174', '4175']);

function sameOriginFallback(rawOrigin: string): string | undefined {
  const trimmed = rawOrigin.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !DEV_FRONTEND_PORTS.has(parsed.port)) {
      return parsed.origin;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function resolveApiBaseUrl(options?: ResolveBaseUrlOptions): string {
  const defaultSearch =
    options?.search !== undefined
      ? options.search
      : typeof window !== 'undefined'
        ? window.location.search
        : '';
  const queryApi = defaultSearch ? new URLSearchParams(defaultSearch).get('api') : null;
  const winOverride =
    options?.globalBase !== undefined
      ? options.globalBase
      : typeof window !== 'undefined'
        ? (window as unknown as { __WORKBENCH_API_BASE__?: string }).__WORKBENCH_API_BASE__
        : undefined;
  const browserOrigin =
    options?.origin !== undefined
      ? options.origin
      : typeof window !== 'undefined'
        ? window.location.origin
        : '';
  const candidate =
    queryApi?.trim() ||
    winOverride?.trim() ||
    options?.envBase?.trim() ||
    options?.fallback?.trim() ||
    sameOriginFallback(browserOrigin) ||
    'http://127.0.0.1:4325';
  return candidate.replace(/\/+$/, '');
}

function appendQuery(params: URLSearchParams, key: string, value: string | number | boolean | undefined): void {
  if (value === undefined || value === false || value === '') return;
  params.set(key, String(value));
}

export class WorkbenchApiClient {
  readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(baseUrl = resolveApiBaseUrl(), fetchImpl?: FetchLike) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  url(path: string): string {
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    return `${this.baseUrl}${cleanPath}`;
  }

  evidenceUrl(applicationId: number, filename: string): string {
    return this.url(`/api/applications/${encodeURIComponent(String(applicationId))}/evidence/${encodeURIComponent(filename)}`);
  }

  effortPdfUrl(filename: string): string {
    return this.url(`/api/effort-pdf/${encodeURIComponent(filename)}`);
  }

  resumeUrl(filename: string): string {
    return this.url(`/api/resumes/${encodeURIComponent(filename)}`);
  }

  trackerMdUrl(): string {
    return this.url('/api/export/tracker.md');
  }

  jobsCsvUrl(): string {
    return this.url('/api/export/jobs.csv');
  }

  private async requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await this.fetchImpl(this.url(path), init);
    if (!res.ok) {
      let payload: ApiErrorPayload = { error: `HTTP ${res.status}`, code: 'HTTP_ERROR' };
      try {
        const parsed = (await res.json()) as Partial<ApiErrorPayload>;
        if (parsed && typeof parsed === 'object') {
          payload = {
            error: parsed.error || payload.error,
            code: parsed.code || payload.code,
            existingJobId: parsed.existingJobId,
            details: parsed.details,
          };
        }
      } catch {
        // Fallback when server returned non-JSON error body
      }
      throw new WorkbenchApiError(res.status, payload);
    }
    return (await res.json()) as T;
  }

  private async requestText(path: string, init?: RequestInit): Promise<string> {
    const res = await this.fetchImpl(this.url(path), init);
    if (!res.ok) {
      throw new WorkbenchApiError(res.status, { error: `HTTP ${res.status}`, code: 'HTTP_ERROR' });
    }
    return res.text();
  }

  healthLive(): Promise<HealthLiveResponse> {
    return this.requestJson<HealthLiveResponse>('/health/live');
  }

  healthReady(): Promise<HealthReadyResponse> {
    return this.requestJson<HealthReadyResponse>('/health/ready');
  }

  getProfile(): Promise<ProfileResponse> {
    return this.requestJson<ProfileResponse>('/api/profile');
  }

  updateProfileSettings(req: ProfileSettingsUpdateRequest): Promise<ProfileResponse> {
    return this.requestJson<ProfileResponse>('/api/profile/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
    });
  }

  listJobs(params: ListJobsParams = {}): Promise<JobsCatalogResponse> {
    const qs = new URLSearchParams();
    appendQuery(qs, 'sector', params.sector);
    appendQuery(qs, 'hills', params.hills);
    appendQuery(qs, 'metroCbd', params.metroCbd);
    appendQuery(qs, 'fresh', params.fresh);
    appendQuery(qs, 'urgent', params.urgent);
    appendQuery(qs, 'triage', params.triage);
    appendQuery(qs, 'portal', params.portal);
    appendQuery(qs, 'search', params.search);
    appendQuery(qs, 'sort', params.sort);
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.offset !== undefined && params.offset > 0) qs.set('offset', String(params.offset));
    const query = qs.toString();
    return this.requestJson<JobsCatalogResponse>(query ? `/api/jobs?${query}` : '/api/jobs');
  }

  scoreJobs(req: ScoreJobsRequest): Promise<ScoreJobsResponse> {
    return this.requestJson<ScoreJobsResponse>('/api/jobs/score', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
    });
  }

  lookupJob(url: string): Promise<LookupJobResponse> {
    return this.requestJson<LookupJobResponse>('/api/jobs/lookup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
    });
  }

  addJob(req: AddJobRequest): Promise<JobRecord> {
    return this.requestJson<JobRecord>('/api/jobs/add', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
    });
  }

  scrapeJobs(req: Partial<ScrapeJobsRequest> = {}): Promise<ScrapeRunReceipt> {
    return this.requestJson<ScrapeRunReceipt>('/api/jobs/scrape', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
    });
  }

  updateTriage(id: string, triageStatus: TriageStatus): Promise<UpdateTriageResponse> {
    return this.requestJson<UpdateTriageResponse>(`/api/jobs/${encodeURIComponent(id)}/triage`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ triageStatus }),
    });
  }

  getState(): Promise<Record<string, TriageStatus>> {
    return this.requestJson<Record<string, TriageStatus>>('/api/state');
  }

  updateState(req: SingleStateCompatRequest | BatchStateCompatRequest): Promise<StateUpdateResponse> {
    return this.requestJson<StateUpdateResponse>('/api/state', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
    });
  }

  upsertIntel(id: string, req: UpsertJobIntelRequest): Promise<JobRecord> {
    return this.requestJson<JobRecord>(`/api/jobs/${encodeURIComponent(id)}/intel`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
    });
  }

  logApplication(formData: FormData): Promise<ApplicationRecord> {
    return this.requestJson<ApplicationRecord>('/api/apply', {
      method: 'POST',
      body: formData,
    });
  }

  uploadEvidence(applicationId: number, files: File[]): Promise<UploadEvidenceResponse> {
    const fd = new FormData();
    for (const file of files) {
      fd.append('files', file);
    }
    return this.requestJson<UploadEvidenceResponse>(
      `/api/applications/${encodeURIComponent(String(applicationId))}/evidence`,
      { method: 'POST', body: fd },
    );
  }

  getEffort(from?: string, to?: string): Promise<EffortReportResponse> {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    const query = qs.toString();
    return this.requestJson<EffortReportResponse>(query ? `/api/effort?${query}` : '/api/effort');
  }

  compileEffortPdf(req: Partial<CompileEffortPdfRequest> = {}): Promise<EffortPdfResponse> {
    return this.requestJson<EffortPdfResponse>('/api/effort-pdf', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
    });
  }

  exportTrackerMd(): Promise<string> {
    return this.requestText('/api/export/tracker.md');
  }

  exportJobsCsv(): Promise<string> {
    return this.requestText('/api/export/jobs.csv');
  }

  previewEmailSync(req: EmailSyncPreviewRequest): Promise<EmailSyncPreviewResponse> {
    return this.requestJson<EmailSyncPreviewResponse>('/api/sync/emails/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
    });
  }

  applyEmailSync(req: EmailSyncApplyRequest): Promise<EmailSyncApplyResponse> {
    return this.requestJson<EmailSyncApplyResponse>('/api/sync/emails/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
    });
  }

  updateApplicationStatus(
    id: number,
    req: UpdateApplicationStatusRequest,
  ): Promise<UpdateApplicationStatusResponse> {
    return this.requestJson<UpdateApplicationStatusResponse>(
      `/api/applications/${encodeURIComponent(String(id))}/status`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(req),
      },
    );
  }
}
