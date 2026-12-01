export type Sector = 'Tech' | 'Office Admin' | 'Retail' | 'Other';
export type TriageStatus = 'Todo' | 'Saved' | 'Skip';
export type ResumeTrack = 'Tech' | 'IT Support' | 'Retail & Admin';
export type ClMode = 'agy' | 'quick';

export interface NormalizedUrl {
  url: string;
  portal: string;
  label: string;
  seekId: string | null;
}

export interface JobLink {
  label: string;
  portal: string;
  url: string;
}

export interface JdIntel {
  salaryLabel?: string;
  teaser?: string;
  bulletPoints?: string[];
  criteria?: string[];
  classification?: string;
  subclassification?: string;
  workArrangement?: string;
  locationLabel?: string;
  resolvedLocation?: string | null;
  fitScore?: number | null;
  ofertaScore?: number | null;
  jdSummary?: string;
  closed?: boolean;
  licenceRisk?: boolean | null;
  source?: string;
}

export interface JdIntelRegistry {
  bySeekId?: Record<string, JdIntel>;
  byWfaId?: Record<string, JdIntel>;
  byLiId?: Record<string, JdIntel>;
}

export interface JobInput {
  rawUrl?: string;
  url: string;
  portal?: string;
  linkLabel?: string;
  seekId?: string | null;
  company: string;
  role: string;
  location?: string;
  workType?: string;
  posted?: string;
  closes?: string;
  rawMeta?: string;
  triageStatus?: TriageStatus;
}

export interface LocationScore {
  resolvedLocation: string;
  locScore: number;
  hills: boolean;
  metroCbd: boolean;
  transitNote: string;
}

export interface CompBand {
  band: 'unknown' | 'junior' | 'mid' | 'senior';
  detail: string;
}

export interface FitScore {
  fitScore: number;
  reason: string;
  licenceRisk: boolean;
}

export interface ScoredJob {
  sector: Sector;
  resolvedLocation: string;
  hills: boolean;
  metroCbd: boolean;
  locScore: number;
  fitScore: number;
  licenceRisk: boolean;
  rating: number;
  salary: string;
  resumeTrack: ResumeTrack;
  clMode: ClMode;
  timing: string;
  urgent: boolean;
  fresh: boolean;
  note: string;
}

export interface CatalogJob {
  id: string;
  sector: Sector;
  company: string;
  role: string;
  location: string;
  hills: boolean;
  metroCbd: boolean;
  workType: string;
  salary: string;
  timing: string;
  posted: string;
  closes: string;
  urgent: boolean;
  fresh: boolean;
  locScore: number;
  fitScore: number;
  licenceRisk: boolean;
  rating: number;
  resumeTrack: ResumeTrack;
  clMode: ClMode;
  note: string;
  triageStatus: TriageStatus;
  trackerNum: number | null;
  trackerStatus: string | null;
  links: JobLink[];
}

export interface CatalogCounts {
  total: number;
  fresh: number;
  tech: number;
  officeAdmin: number;
  retail: number;
  other: number;
  hills: number;
  metroCbd: number;
  urgent: number;
}

export interface CatalogResult {
  generatedAt: string;
  counts: CatalogCounts;
  jobs: CatalogJob[];
}

export interface TrackerMatch {
  num: number;
  company: string;
  role: string;
  score: string;
  status: string;
  url: string;
}

export interface TrackerIndex {
  byUrl: Map<string, TrackerMatch>;
  bySeekId: Map<string, TrackerMatch>;
  byWfaId: Map<string, TrackerMatch>;
  byCompanyRole: Map<string, TrackerMatch>;
}

export interface SeekJobMetadata {
  seekId: string;
  title: string;
  role: string;
  company: string;
  location: string;
  workType: string;
  postedDate: string;
  salaryLabel: string;
  teaser: string;
  bulletPoints: string[];
  classification: string;
  subclassification: string;
  workArrangement: string;
}

export interface JsonLdLookupResult {
  fetched: boolean;
  source: string | null;
  role: string;
  company: string;
  location: string;
  workType: string;
  postedDate: string;
  teaser: string;
  pageTitle: string;
  reason: string;
}

export interface EffortRowInput {
  num: number;
  date: string;
  dateBasis: 'status-log' | 'tracker';
  company: string;
  role: string;
  status: string;
  via: string;
  reference: string;
  url: string;
  evidenceFiles: string[];
}

export interface EffortReportInput {
  from: string;
  to: string;
  generatedOn: string;
  total: number;
  withEvidence: number;
  missingEvidence: number;
  rows: EffortRowInput[];
}
