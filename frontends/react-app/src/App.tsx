import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  WorkbenchApiClient,
  resolveApiBaseUrl,
  type CatalogCounts,
  type JobRecord,
  type JobSort,
  type ProfileResponse,
  type ResumeFile,
  type Sector,
  type TriageStatus,
} from '@job-workbench/api-client';
import { AddJobModal } from './components/AddJobModal.tsx';
import { ApplyModal } from './components/ApplyModal.tsx';
import { EffortModal } from './components/EffortModal.tsx';
import { IntelModal } from './components/IntelModal.tsx';
import { JobCard } from './components/JobCard.tsx';
import { QuickSwapDrawer } from './components/QuickSwapDrawer.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';

const SECTORS: readonly (Sector | '')[] = ['', 'Tech', 'Office Admin', 'Retail', 'Other'];
const TRIAGES: readonly (TriageStatus | '')[] = ['', 'Todo', 'Saved', 'Skip'];
const PAGE_STEP = 50;

export function App() {
  const client = useMemo(
    () =>
      new WorkbenchApiClient(
        resolveApiBaseUrl({ envBase: import.meta.env.VITE_API_BASE_URL }),
      ),
    [],
  );

  const [runtime, setRuntime] = useState('connecting...');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [counts, setCounts] = useState<CatalogCounts | null>(null);
  const [monthApplied, setMonthApplied] = useState(0);
  const [resumes, setResumes] = useState<ResumeFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [toast, setToast] = useState('');
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [scraping, setScraping] = useState(false);

  // Filters & sort
  const [sector, setSector] = useState<Sector | ''>('');
  const [hills, setHills] = useState(false);
  const [metroCbd, setMetroCbd] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [urgent, setUrgent] = useState(false);
  const [triage, setTriage] = useState<TriageStatus | ''>('');
  const [portal, setPortal] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<JobSort>('rating');
  const [pageLimit, setPageLimit] = useState(PAGE_STEP);

  // Overlays
  const [showAddModal, setShowAddModal] = useState(false);
  const [applyJob, setApplyJob] = useState<JobRecord | null | undefined>(undefined);
  const [showEffortModal, setShowEffortModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [quickSwapJob, setQuickSwapJob] = useState<JobRecord | null>(null);
  const [intelJob, setIntelJob] = useState<JobRecord | null>(null);

  const homeLabel = profile?.locationLabels.homeLabel || 'Local Zone';
  const metroLabel = profile?.locationLabels.metroLabel || 'Direct Transit';

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(''), 3200);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const loadHealth = useCallback(async () => {
    try {
      const ready = await client.healthReady();
      setRuntime(ready.runtime);
    } catch {
      setRuntime('offline');
    }
  }, [client]);

  const loadProfile = useCallback(async () => {
    try {
      const p = await client.getProfile();
      setProfile(p);
    } catch {
      // Fall back to default labels if /api/profile is unreachable
    }
  }, [client]);

  const catalogReqSeq = useRef(0);

  const loadCatalog = useCallback(async () => {
    const reqId = ++catalogReqSeq.current;
    setLoading(true);
    setErrorMsg('');
    try {
      const data = await client.listJobs({
        sector: sector || undefined,
        hills: hills || undefined,
        metroCbd: metroCbd || undefined,
        fresh: fresh || undefined,
        urgent: urgent || undefined,
        triage: triage || undefined,
        portal: portal || undefined,
        search: search.trim() || undefined,
        sort,
        limit: pageLimit + 1,
      });
      if (reqId !== catalogReqSeq.current) return;
      setJobs(data.jobs);
      setCounts(data.counts);
      setMonthApplied(data.monthApplied);
      setResumes(data.resumes);
    } catch (err) {
      if (reqId !== catalogReqSeq.current) return;
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load catalog');
    } finally {
      if (reqId === catalogReqSeq.current) setLoading(false);
    }
  }, [client, sector, hills, metroCbd, fresh, urgent, triage, portal, search, sort, pageLimit]);

  useEffect(() => {
    void loadHealth();
    void loadProfile();
  }, [loadHealth, loadProfile]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const portals = useMemo(() => {
    const set = new Set<string>(['SEEK']);
    for (const job of jobs) {
      for (const link of job.links) {
        if (link.portal) set.add(link.portal);
      }
    }
    return [...set].sort();
  }, [jobs]);

  const shownJobs = useMemo(() => jobs.slice(0, pageLimit), [jobs, pageLimit]);
  const hasMore = jobs.length > pageLimit;

  async function handleTriage(jobId: string, status: TriageStatus) {
    setBusyJobId(jobId);
    try {
      await client.updateTriage(jobId, status);
      setJobs((prev) =>
        prev.map((item) => (item.id === jobId ? { ...item, triageStatus: status } : item)),
      );
      if (triage && triage !== status) {
        await loadCatalog();
      }
      notify(`Updated ${jobId} -> ${status}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update triage');
    } finally {
      setBusyJobId(null);
    }
  }

  async function handleScrape() {
    setScraping(true);
    try {
      const receipt = await client.scrapeJobs({ sinceDays: 14, dryRun: false, company: 'SEEK' });
      notify(`Scrape ${receipt.status}: +${receipt.addedCount} added, ${receipt.duplicateCount} dup`);
      await loadCatalog();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Scrape failed');
    } finally {
      setScraping(false);
    }
  }

  function resetFilters() {
    setSector('');
    setHills(false);
    setMetroCbd(false);
    setFresh(false);
    setUrgent(false);
    setTriage('');
    setPortal('');
    setSearch('');
    setSort('rating');
    setPageLimit(PAGE_STEP);
  }

  return (
    <div className="wrap">
      <header className="card header-card">
        <div className="header-top">
          <div className="header-title-block">
            <div className="title-row">
              <h1>job-workbench</h1>
              <span className="badge badge-accent" data-testid="runtime-badge">
                {runtime}
              </span>
              <span className="badge">React 19</span>
            </div>
            <p className="subtitle">
              Job triage ({homeLabel} / {metroLabel}), portal lookup, effort PDF export, and Quick-Swap kit.
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={theme === 'dark'}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Dark mode (switch to light)' : 'Light mode (switch to dark)'}
            className="theme-toggle"
            data-testid="theme-toggle"
            data-theme-mode={theme}
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
          >
            <span className="theme-toggle-track" aria-hidden="true">
              <svg className="theme-toggle-track-icon sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
              <svg className="theme-toggle-track-icon moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            </span>
            <span className="theme-toggle-thumb" aria-hidden="true">
              <svg className="theme-toggle-icon sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
              <svg className="theme-toggle-icon moon" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            </span>
          </button>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className="btn"
            data-testid="btn-refresh"
            onClick={() => {
              void loadHealth();
              void loadCatalog();
            }}
          >
            Refresh
          </button>
            <button
              type="button"
              className="btn"
              data-testid="btn-scrape"
              disabled={scraping}
              onClick={() => void handleScrape()}
            >
              {scraping ? 'Scraping...' : 'Scrape SEEK'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="btn-open-add-job"
              onClick={() => setShowAddModal(true)}
            >
              Add Job
            </button>
            <button
              type="button"
              className="btn"
              data-testid="btn-open-effort"
              onClick={() => setShowEffortModal(true)}
            >
              Effort Report
            </button>
            <button
              type="button"
              className="btn"
              data-testid="btn-open-settings"
              onClick={() => setShowSettingsModal(true)}
            >
              Settings
            </button>
            <a
              className="btn"
              data-testid="btn-export-tracker"
              href={client.trackerMdUrl()}
              download="applications.md"
            >
              Export Tracker MD
            </a>
            <a
              className="btn"
              data-testid="btn-export-csv"
              href={client.jobsCsvUrl()}
              download="jobs.csv"
            >
              Export CSV
            </a>
        </div>

        <div className="kpi-grid">
          <div className="kpi">
            <div className="kpi-label">Total Jobs</div>
            <div className="kpi-val" data-testid="kpi-total">
              {counts?.total ?? 0}
            </div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Fresh (&le; 48h)</div>
            <div className="kpi-val success" data-testid="kpi-fresh">
              {counts?.fresh ?? 0}
            </div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Urgent</div>
            <div className="kpi-val warning" data-testid="kpi-urgent">
              {counts?.urgent ?? 0}
            </div>
          </div>
          <div className="kpi">
            <div className="kpi-label" data-testid="kpi-hills-label">{homeLabel}</div>
            <div className="kpi-val accent" data-testid="kpi-hills">
              {counts?.hills ?? 0}
            </div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Month Applied</div>
            <div className="kpi-val" data-testid="kpi-month-applied">
              {monthApplied}
            </div>
          </div>
        </div>

        {resumes.length > 0 ? (
          <div className="resume-section">
            <div className="resume-head">
              <strong>Track Resumes</strong>
              <span className="group-label">Pre-compiled PDFs served from backend</span>
            </div>
            <div className="resume-grid">
              {resumes.map((resume) => (
                <div key={resume.key} className="resume-card">
                  <div className="resume-title-row">
                    <span className="resume-title">{resume.key}</span>
                    <span className={`badge${resume.exists ? ' badge-success' : ' badge-warning'}`}>
                      {resume.exists ? 'Ready' : 'Missing'}
                    </span>
                  </div>
                  <p className="resume-desc">{resume.subtitle}</p>
                  <div className="btn-row">
                    <a
                      className="btn"
                      data-testid={`resume-link-${resume.key}`}
                      href={client.resumeUrl(resume.file)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {resume.file}
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </header>

      <section className="card toolbar" aria-label="Job filters">
        <div className="filter-row">
          <div className="pill-group">
            <span className="group-label">Sector</span>
            {SECTORS.map((item) => {
              const testId = item ? `filter-sector-${item}` : 'filter-sector-all';
              const active = sector === item;
              return (
                <button
                  key={testId}
                  type="button"
                  className={`btn btn-pill${active ? ' btn-active' : ''}`}
                  data-testid={testId}
                  onClick={() => {
                    setSector(item);
                    setPageLimit(PAGE_STEP);
                  }}
                >
                  {item || 'All'}
                </button>
              );
            })}
          </div>

          <div className="pill-group">
            <span className="group-label">Flags</span>
            <button
              type="button"
              className={`btn btn-pill${hills ? ' btn-active' : ''}`}
              data-testid="filter-hills"
              onClick={() => {
                setHills((v) => !v);
                setPageLimit(PAGE_STEP);
              }}
            >
              {homeLabel} ({counts?.hills ?? 0})
            </button>
            <button
              type="button"
              className={`btn btn-pill${metroCbd ? ' btn-active' : ''}`}
              data-testid="filter-metroCbd"
              onClick={() => {
                setMetroCbd((v) => !v);
                setPageLimit(PAGE_STEP);
              }}
            >
              {metroLabel} ({counts?.metroCbd ?? 0})
            </button>
            <button
              type="button"
              className={`btn btn-pill${fresh ? ' btn-active' : ''}`}
              data-testid="filter-fresh"
              onClick={() => {
                setFresh((v) => !v);
                setPageLimit(PAGE_STEP);
              }}
            >
              Fresh ({counts?.fresh ?? 0})
            </button>
            <button
              type="button"
              className={`btn btn-pill${urgent ? ' btn-active' : ''}`}
              data-testid="filter-urgent"
              onClick={() => {
                setUrgent((v) => !v);
                setPageLimit(PAGE_STEP);
              }}
            >
              Urgent ({counts?.urgent ?? 0})
            </button>
          </div>
        </div>

        <div className="filter-row bordered">
          <div className="pill-group">
            <span className="group-label">Triage</span>
            {TRIAGES.map((item) => {
              const testId = item ? `filter-triage-${item}` : 'filter-triage-all';
              const active = triage === item;
              return (
                <button
                  key={testId}
                  type="button"
                  className={`btn btn-pill${active ? ' btn-active' : ''}`}
                  data-testid={testId}
                  onClick={() => {
                    setTriage(item);
                    setPageLimit(PAGE_STEP);
                  }}
                >
                  {item || 'All'}
                </button>
              );
            })}
          </div>

          <div className="btn-row">
            <input
              type="search"
              className="input"
              placeholder="Search role, company, location..."
              data-testid="filter-search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPageLimit(PAGE_STEP);
              }}
            />
            <select
              className="select"
              data-testid="filter-portal"
              value={portal}
              onChange={(e) => {
                setPortal(e.target.value);
                setPageLimit(PAGE_STEP);
              }}
            >
              <option value="">All portals</option>
              {portals.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select
              className="select"
              data-testid="filter-sort"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as JobSort);
                setPageLimit(PAGE_STEP);
              }}
            >
              <option value="rating">Sort: Rating</option>
              <option value="fit">Sort: Fit Score</option>
              <option value="loc">Sort: Location</option>
              <option value="closes">Sort: Closing Soon</option>
              <option value="posted">Sort: Most Recent</option>
            </select>
            <button type="button" className="btn" data-testid="btn-reset-filters" onClick={resetFilters}>
              Reset
            </button>
            <span className="badge" data-testid="jobs-shown-count">
              {shownJobs.length}
              {hasMore ? '+' : ''} shown
            </span>
          </div>
        </div>
      </section>

      {errorMsg ? <div className="error-banner">{errorMsg}</div> : null}

      <main className="job-list">
        {loading && jobs.length === 0 ? (
          <div className="card empty-state">Loading catalog...</div>
        ) : shownJobs.length === 0 ? (
          <div className="card empty-state">No jobs match the current filters.</div>
        ) : (
          shownJobs.map((job) => (
            <JobCard
              key={job.id}
              job={job}
              homeLabel={homeLabel}
              metroLabel={metroLabel}
              busy={busyJobId === job.id}
              onTriage={handleTriage}
              onQuickSwap={(target) => setQuickSwapJob(target)}
              onLogApply={(target) => setApplyJob(target)}
              onIntel={(target) => setIntelJob(target)}
            />
          ))
        )}

        {hasMore ? (
          <div className="load-more-row">
            <button
              type="button"
              className="btn"
              data-testid="btn-load-more"
              onClick={() => setPageLimit((prev) => prev + PAGE_STEP)}
            >
              Load More Jobs
            </button>
          </div>
        ) : null}
      </main>

      {showAddModal ? (
        <AddJobModal
          client={client}
          onClose={() => setShowAddModal(false)}
          onCreated={(job) => {
            setShowAddModal(false);
            notify(`Added ${job.company} - ${job.role}`);
            void loadCatalog();
          }}
        />
      ) : null}

      {applyJob !== undefined ? (
        <ApplyModal
          client={client}
          job={applyJob}
          onClose={() => setApplyJob(undefined)}
          onLogged={() => {
            void loadCatalog();
          }}
        />
      ) : null}

      {showEffortModal ? (
        <EffortModal
          client={client}
          heading={profile?.reportPreset.heading}
          onClose={() => setShowEffortModal(false)}
        />
      ) : null}

      {showSettingsModal ? (
        <SettingsModal
          client={client}
          profile={profile}
          onClose={() => setShowSettingsModal(false)}
          onSaved={(updated) => {
            setProfile(updated);
            setShowSettingsModal(false);
            notify('Saved profile settings.');
          }}
        />
      ) : null}

      {quickSwapJob ? (
        <QuickSwapDrawer
          job={quickSwapJob}
          profile={profile}
          onClose={() => setQuickSwapJob(null)}
          onNotify={notify}
        />
      ) : null}

      {intelJob ? (
        <IntelModal
          client={client}
          job={intelJob}
          onClose={() => setIntelJob(null)}
          onSaved={(updated) => {
            setIntelJob(null);
            setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
            notify(`Saved intel for ${updated.company}`);
          }}
        />
      ) : null}

      {toast ? (
        <div className="toast" role="status">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
