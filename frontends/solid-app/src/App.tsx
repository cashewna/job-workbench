import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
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
  const client = new WorkbenchApiClient(
    resolveApiBaseUrl({ envBase: import.meta.env.VITE_API_BASE_URL }),
  );

  const [runtime, setRuntime] = createSignal('connecting...');
  const [theme, setTheme] = createSignal<'light' | 'dark'>('light');
  const [jobs, setJobs] = createSignal<JobRecord[]>([]);
  const [counts, setCounts] = createSignal<CatalogCounts | null>(null);
  const [monthApplied, setMonthApplied] = createSignal(0);
  const [resumes, setResumes] = createSignal<ResumeFile[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [errorMsg, setErrorMsg] = createSignal('');
  const [toast, setToast] = createSignal('');
  const [busyJobId, setBusyJobId] = createSignal<string | null>(null);
  const [scraping, setScraping] = createSignal(false);

  const [sector, setSector] = createSignal<Sector | ''>('');
  const [hills, setHills] = createSignal(false);
  const [metroCbd, setMetroCbd] = createSignal(false);
  const [fresh, setFresh] = createSignal(false);
  const [urgent, setUrgent] = createSignal(false);
  const [triage, setTriage] = createSignal<TriageStatus | ''>('');
  const [portal, setPortal] = createSignal('');
  const [search, setSearch] = createSignal('');
  const [sort, setSort] = createSignal<JobSort>('rating');
  const [pageLimit, setPageLimit] = createSignal(PAGE_STEP);

  const [showAddModal, setShowAddModal] = createSignal(false);
  const [applyTarget, setApplyTarget] = createSignal<{ open: boolean; job: JobRecord | null }>({
    open: false,
    job: null,
  });
  const [showEffortModal, setShowEffortModal] = createSignal(false);
  const [showSettingsModal, setShowSettingsModal] = createSignal(false);
  const [profile, setProfile] = createSignal<ProfileResponse | null>(null);
  const [quickSwapJob, setQuickSwapJob] = createSignal<JobRecord | null>(null);
  const [intelJob, setIntelJob] = createSignal<JobRecord | null>(null);

  const homeLabel = () => profile()?.locationLabels.homeLabel || 'Local Zone';
  const metroLabel = () => profile()?.locationLabels.metroLabel || 'Direct Transit';

  function notify(msg: string) {
    setToast(msg);
  }

  createEffect(
    () => toast(),
    (msg) => {
      if (!msg) return;
      const id = window.setTimeout(() => setToast(''), 3200);
      return () => window.clearTimeout(id);
    },
  );

  createEffect(
    () => theme(),
    (t) => {
      document.documentElement.setAttribute('data-theme', t);
    },
  );

  async function loadHealth() {
    try {
      const ready = await client.healthReady();
      setRuntime(ready.runtime);
    } catch {
      setRuntime('offline');
    }
  }

  async function loadProfile() {
    try {
      const p = await client.getProfile();
      setProfile(p);
    } catch {
      // Fall back to default labels if /api/profile is unreachable
    }
  }

  const filterParams = createMemo(() => ({
    sector: sector() || undefined,
    hills: hills() || undefined,
    metroCbd: metroCbd() || undefined,
    fresh: fresh() || undefined,
    urgent: urgent() || undefined,
    triage: triage() || undefined,
    portal: portal() || undefined,
    search: search().trim() || undefined,
    sort: sort(),
    limit: pageLimit() + 1,
  }));

  let catalogReqSeq = 0;

  async function loadCatalog(params = filterParams()) {
    const reqId = ++catalogReqSeq;
    setLoading(true);
    setErrorMsg('');
    try {
      const data = await client.listJobs(params);
      if (reqId !== catalogReqSeq) return;
      setJobs(data.jobs);
      setCounts(data.counts);
      setMonthApplied(data.monthApplied);
      setResumes(data.resumes);
    } catch (err) {
      if (reqId !== catalogReqSeq) return;
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load catalog');
    } finally {
      if (reqId === catalogReqSeq) setLoading(false);
    }
  }

  void loadHealth();
  void loadProfile();

  createEffect(
    () => filterParams(),
    (params) => {
      void loadCatalog(params);
    },
  );

  const portals = createMemo(() => {
    const set = new Set<string>(['SEEK']);
    for (const job of jobs()) {
      for (const link of job.links) {
        if (link.portal) set.add(link.portal);
      }
    }
    return [...set].sort();
  });

  const shownJobs = createMemo(() => jobs().slice(0, pageLimit()));
  const hasMore = createMemo(() => jobs().length > pageLimit());

  async function handleTriage(jobId: string, status: TriageStatus) {
    setBusyJobId(jobId);
    try {
      await client.updateTriage(jobId, status);
      setJobs((prev) =>
        prev.map((item) => (item.id === jobId ? { ...item, triageStatus: status } : item)),
      );
      if (triage() && triage() !== status) {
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
    <div class="wrap">
      <header class="card header-card">
        <div class="header-top">
          <div class="header-title-block">
            <div class="title-row">
              <h1>job-workbench</h1>
              <span class="badge badge-accent" data-testid="runtime-badge">
                {runtime()}
              </span>
              <span class="badge">SolidJS 2</span>
            </div>
            <p class="subtitle">
              Job triage ({homeLabel()} / {metroLabel()}), portal lookup, effort PDF export, and Quick-Swap kit.
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={theme() === 'dark' ? 'true' : 'false'}
            aria-label={theme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme() === 'dark' ? 'Dark mode (switch to light)' : 'Light mode (switch to dark)'}
            class="theme-toggle"
            data-testid="theme-toggle"
            data-theme-mode={theme()}
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
          >
            <span class="theme-toggle-track" aria-hidden="true">
              <svg class="theme-toggle-track-icon sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
              <svg class="theme-toggle-track-icon moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            </span>
            <span class="theme-toggle-thumb" aria-hidden="true">
              <svg class="theme-toggle-icon sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
              <svg class="theme-toggle-icon moon" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            </span>
          </button>
        </div>

        <div class="header-actions">
          <button
            type="button"
            class="btn"
            data-testid="btn-refresh"
            onClick={() => {
              void loadHealth();
              void loadProfile();
              void loadCatalog();
            }}
          >
            Refresh
          </button>
            <button
              type="button"
              class="btn"
              data-testid="btn-scrape"
              disabled={scraping()}
              onClick={() => void handleScrape()}
            >
              {scraping() ? 'Scraping...' : 'Scrape SEEK'}
            </button>
            <button
              type="button"
              class="btn btn-primary"
              data-testid="btn-open-add-job"
              onClick={() => setShowAddModal(true)}
            >
              Add Job
            </button>
            <button
              type="button"
              class="btn"
              data-testid="btn-open-effort"
              onClick={() => setShowEffortModal(true)}
            >
              Effort Report
            </button>
            <button
              type="button"
              class="btn"
              data-testid="btn-open-settings"
              onClick={() => setShowSettingsModal(true)}
            >
              Settings
            </button>
            <a
              class="btn"
              data-testid="btn-export-tracker"
              href={client.trackerMdUrl()}
              download="applications.md"
            >
              Export Tracker MD
            </a>
            <a
              class="btn"
              data-testid="btn-export-csv"
              href={client.jobsCsvUrl()}
              download="jobs.csv"
            >
              Export CSV
            </a>
        </div>

        <div class="kpi-grid">
          <div class="kpi">
            <div class="kpi-label">Total Jobs</div>
            <div class="kpi-val" data-testid="kpi-total">
              {counts()?.total ?? 0}
            </div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Fresh (&le; 48h)</div>
            <div class="kpi-val success" data-testid="kpi-fresh">
              {counts()?.fresh ?? 0}
            </div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Urgent</div>
            <div class="kpi-val warning" data-testid="kpi-urgent">
              {counts()?.urgent ?? 0}
            </div>
          </div>
          <div class="kpi">
            <div class="kpi-label" data-testid="kpi-hills-label">{homeLabel()}</div>
            <div class="kpi-val accent" data-testid="kpi-hills">
              {counts()?.hills ?? 0}
            </div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Month Applied</div>
            <div class="kpi-val" data-testid="kpi-month-applied">
              {monthApplied()}
            </div>
          </div>
        </div>

        <Show when={resumes().length > 0}>
          <div class="resume-section">
            <div class="resume-head">
              <strong>Track Resumes</strong>
              <span class="group-label">Pre-compiled PDFs served from backend</span>
            </div>
            <div class="resume-grid">
              <For each={resumes()}>
                {(resume) => (
                  <div class="resume-card">
                    <div class="resume-title-row">
                      <span class="resume-title">{resume.key}</span>
                      <span class={`badge${resume.exists ? ' badge-success' : ' badge-warning'}`}>
                        {resume.exists ? 'Ready' : 'Missing'}
                      </span>
                    </div>
                    <p class="resume-desc">{resume.subtitle}</p>
                    <div class="btn-row">
                      <a
                        class="btn"
                        data-testid={`resume-link-${resume.key}`}
                        href={client.resumeUrl(resume.file)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {resume.file}
                      </a>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>
      </header>

      <section class="card toolbar" aria-label="Job filters">
        <div class="filter-row">
          <div class="pill-group">
            <span class="group-label">Sector</span>
            <For each={SECTORS}>
              {(item) => {
                const testId = item ? `filter-sector-${item}` : 'filter-sector-all';
                return (
                  <button
                    type="button"
                    class={`btn btn-pill${sector() === item ? ' btn-active' : ''}`}
                    data-testid={testId}
                    onClick={() => {
                      setSector(item);
                      setPageLimit(PAGE_STEP);
                    }}
                  >
                    {item || 'All'}
                  </button>
                );
              }}
            </For>
          </div>

          <div class="pill-group">
            <span class="group-label">Flags</span>
            <button
              type="button"
              class={`btn btn-pill${hills() ? ' btn-active' : ''}`}
              data-testid="filter-hills"
              onClick={() => {
                setHills((v) => !v);
                setPageLimit(PAGE_STEP);
              }}
            >
              {homeLabel()} ({counts()?.hills ?? 0})
            </button>
            <button
              type="button"
              class={`btn btn-pill${metroCbd() ? ' btn-active' : ''}`}
              data-testid="filter-metroCbd"
              onClick={() => {
                setMetroCbd((v) => !v);
                setPageLimit(PAGE_STEP);
              }}
            >
              {metroLabel()} ({counts()?.metroCbd ?? 0})
            </button>
            <button
              type="button"
              class={`btn btn-pill${fresh() ? ' btn-active' : ''}`}
              data-testid="filter-fresh"
              onClick={() => {
                setFresh((v) => !v);
                setPageLimit(PAGE_STEP);
              }}
            >
              Fresh ({counts()?.fresh ?? 0})
            </button>
            <button
              type="button"
              class={`btn btn-pill${urgent() ? ' btn-active' : ''}`}
              data-testid="filter-urgent"
              onClick={() => {
                setUrgent((v) => !v);
                setPageLimit(PAGE_STEP);
              }}
            >
              Urgent ({counts()?.urgent ?? 0})
            </button>
          </div>
        </div>

        <div class="filter-row bordered">
          <div class="pill-group">
            <span class="group-label">Triage</span>
            <For each={TRIAGES}>
              {(item) => {
                const testId = item ? `filter-triage-${item}` : 'filter-triage-all';
                return (
                  <button
                    type="button"
                    class={`btn btn-pill${triage() === item ? ' btn-active' : ''}`}
                    data-testid={testId}
                    onClick={() => {
                      setTriage(item);
                      setPageLimit(PAGE_STEP);
                    }}
                  >
                    {item || 'All'}
                  </button>
                );
              }}
            </For>
          </div>

          <div class="btn-row">
            <input
              type="search"
              class="input"
              placeholder="Search role, company, location..."
              data-testid="filter-search"
              value={search()}
              onInput={(e) => {
                setSearch(e.currentTarget.value);
                setPageLimit(PAGE_STEP);
              }}
            />
            <select
              class="select"
              data-testid="filter-portal"
              value={portal()}
              onChange={(e) => {
                setPortal(e.currentTarget.value);
                setPageLimit(PAGE_STEP);
              }}
            >
              <option value="">All portals</option>
              <For each={portals()}>
                {(p) => <option value={p}>{p}</option>}
              </For>
            </select>
            <select
              class="select"
              data-testid="filter-sort"
              value={sort()}
              onChange={(e) => {
                setSort(e.currentTarget.value as JobSort);
                setPageLimit(PAGE_STEP);
              }}
            >
              <option value="rating">Sort: Rating</option>
              <option value="fit">Sort: Fit Score</option>
              <option value="loc">Sort: Location</option>
              <option value="closes">Sort: Closing Soon</option>
              <option value="posted">Sort: Most Recent</option>
            </select>
            <button type="button" class="btn" data-testid="btn-reset-filters" onClick={resetFilters}>
              Reset
            </button>
            <span class="badge" data-testid="jobs-shown-count">
              {shownJobs().length}
              {hasMore() ? '+' : ''} shown
            </span>
          </div>
        </div>
      </section>

      <Show when={errorMsg()}>
        {(msg) => <div class="error-banner">{msg()}</div>}
      </Show>

      <main class="job-list">
        <Show
          when={!(loading() && jobs().length === 0)}
          fallback={<div class="card empty-state">Loading catalog...</div>}
        >
          <Show
            when={shownJobs().length > 0}
            fallback={<div class="card empty-state">No jobs match the current filters.</div>}
          >
            <For each={shownJobs()}>
              {(job) => (
                <JobCard
                  job={job}
                  homeLabel={homeLabel()}
                  metroLabel={metroLabel()}
                  busy={busyJobId() === job.id}
                  onTriage={(id, status) => void handleTriage(id, status)}
                  onQuickSwap={(target) => setQuickSwapJob(target)}
                  onLogApply={(target) => setApplyTarget({ open: true, job: target })}
                  onIntel={(target) => setIntelJob(target)}
                />
              )}
            </For>
          </Show>
        </Show>

        <Show when={hasMore()}>
          <div class="load-more-row">
            <button
              type="button"
              class="btn"
              data-testid="btn-load-more"
              onClick={() => setPageLimit((prev) => prev + PAGE_STEP)}
            >
              Load More Jobs
            </button>
          </div>
        </Show>
      </main>

      <Show when={showAddModal()}>
        <AddJobModal
          client={client}
          onClose={() => setShowAddModal(false)}
          onCreated={(job) => {
            setShowAddModal(false);
            notify(`Added ${job.company} - ${job.role}`);
            void loadCatalog();
          }}
        />
      </Show>

      <Show when={applyTarget().open}>
        <ApplyModal
          client={client}
          job={applyTarget().job}
          onClose={() => setApplyTarget({ open: false, job: null })}
          onLogged={() => {
            void loadCatalog();
          }}
        />
      </Show>

      <Show when={showEffortModal()}>
        <EffortModal
          client={client}
          heading={profile()?.reportPreset.heading}
          onClose={() => setShowEffortModal(false)}
        />
      </Show>

      <Show when={showSettingsModal()}>
        <SettingsModal
          client={client}
          profile={profile()}
          onClose={() => setShowSettingsModal(false)}
          onSaved={(updated) => {
            setProfile(updated);
            setShowSettingsModal(false);
            notify('Saved profile settings.');
          }}
        />
      </Show>

      <Show when={quickSwapJob()} keyed>
        {(job) => (
          <QuickSwapDrawer
            job={job}
            profile={profile()}
            onClose={() => setQuickSwapJob(null)}
            onNotify={notify}
          />
        )}
      </Show>

      <Show when={intelJob()} keyed>
        {(job) => (
          <IntelModal
            client={client}
            job={job}
            onClose={() => setIntelJob(null)}
            onSaved={(updated) => {
              setIntelJob(null);
              setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
              notify(`Saved intel for ${updated.company}`);
            }}
          />
        )}
      </Show>

      <Show when={toast()}>
        {(msg) => (
          <div class="toast" role="status">
            {msg()}
          </div>
        )}
      </Show>
    </div>
  );
}
