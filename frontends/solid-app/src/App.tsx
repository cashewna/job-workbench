import { For, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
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
import { ApplicationsView } from './components/ApplicationsView.tsx';
import { ApplyModal } from './components/ApplyModal.tsx';
import { CommandPalette, type ThemePalette } from './components/CommandPalette.tsx';
import { EffortModal } from './components/EffortModal.tsx';
import { GlossaryModal } from './components/GlossaryModal.tsx';
import { IntelModal } from './components/IntelModal.tsx';
import { JobCard } from './components/JobCard.tsx';
import { JobInspector } from './components/JobInspector.tsx';
import { QuickSwapDrawer } from './components/QuickSwapDrawer.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';

const SECTORS: readonly (Sector | '')[] = ['', 'Tech', 'Office Admin', 'Retail', 'Other'];
const TRIAGES: readonly (TriageStatus | '')[] = ['', 'Todo', 'Saved', 'Skip'];
const PAGE_STEP = 50;
const THEME_STORAGE_KEY = 'jw-solid-theme';

function getInitialTheme(): ThemePalette {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'ayu-light' || saved === 'ayu-mirage' || saved === 'ayu-dark') return saved;
    if (saved === 'light') return 'ayu-light';
    if (saved === 'mirage') return 'ayu-mirage';
    if (saved === 'dark') return 'ayu-dark';
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return 'ayu-dark';
}

export function App() {
  const client = new WorkbenchApiClient(
    resolveApiBaseUrl({ envBase: import.meta.env.VITE_API_BASE_URL }),
  );

  const [runtime, setRuntime] = createSignal('connecting...');
  const [theme, setTheme] = createSignal<ThemePalette>(getInitialTheme());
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
  const [debouncedSearch, setDebouncedSearch] = createSignal('');
  const [sort, setSort] = createSignal<JobSort>('rating');
  const [pageLimit, setPageLimit] = createSignal(PAGE_STEP);

  const [selectedJobId, setSelectedJobId] = createSignal<string | null>(null);
  const [activeView, setActiveView] = createSignal<'queue' | 'analytics'>('queue');
  const [analyticsRefreshTick, setAnalyticsRefreshTick] = createSignal(0);
  const [totalApplications, setTotalApplications] = createSignal(0);
  const [openMenu, setOpenMenu] = createSignal<'none' | 'export' | 'resumes'>('none');
  const [showCommandPalette, setShowCommandPalette] = createSignal(false);
  const [showAddModal, setShowAddModal] = createSignal(false);
  const [applyTarget, setApplyTarget] = createSignal<{ open: boolean; job: JobRecord | null }>({
    open: false,
    job: null,
  });
  const [showEffortModal, setShowEffortModal] = createSignal(false);
  const [showSettingsModal, setShowSettingsModal] = createSignal(false);
  const [showGlossaryModal, setShowGlossaryModal] = createSignal(false);
  const [profile, setProfile] = createSignal<ProfileResponse | null>(null);
  const [quickSwapJob, setQuickSwapJob] = createSignal<JobRecord | null>(null);
  const [intelJob, setIntelJob] = createSignal<JobRecord | null>(null);

  let searchInputRef: HTMLInputElement | undefined;

  const homeLabel = () => profile()?.locationLabels.homeLabel || 'Local Zone';
  const metroLabel = () => profile()?.locationLabels.metroLabel || 'Direct Transit';
  const readyResumeCount = createMemo(() => resumes().filter((r) => r.exists).length);

  createEffect(
    () => openMenu(),
    (menu) => {
      if (menu === 'none') return;
      const onDocClick = (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (!target?.closest('.popover-wrap')) {
          setOpenMenu('none');
        }
      };
      document.addEventListener('click', onDocClick);
      return () => document.removeEventListener('click', onDocClick);
    },
  );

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
    (palette) => {
      document.documentElement.setAttribute('data-theme', palette === 'ayu-light' ? 'light' : 'dark');
      document.documentElement.setAttribute('data-palette', palette);
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, palette);
      } catch {
        // Ignore storage errors
      }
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

  createEffect(
    () => search(),
    (q) => {
      const id = window.setTimeout(() => setDebouncedSearch(q), 180);
      return () => window.clearTimeout(id);
    },
  );

  const filterParams = createMemo(() => ({
    sector: sector() || undefined,
    hills: hills() || undefined,
    metroCbd: metroCbd() || undefined,
    fresh: fresh() || undefined,
    urgent: urgent() || undefined,
    triage: triage() || undefined,
    portal: portal() || undefined,
    search: debouncedSearch().trim() || undefined,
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

  async function loadApplicationCount() {
    try {
      const report = await client.getEffort('2000-01-01', '2099-12-31');
      setTotalApplications(report.total);
    } catch {
      // Ignore count fetch error when backend is offline
    }
  }

  void loadHealth();
  void loadProfile();
  void loadApplicationCount();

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

  const selectedJob = createMemo(() => {
    const list = shownJobs();
    if (list.length === 0) return null;
    const currentId = selectedJobId();
    return list.find((j) => j.id === currentId) ?? list[0];
  });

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
    setDebouncedSearch('');
    setSort('rating');
    setPageLimit(PAGE_STEP);
  }

  function anyOverlayOpen() {
    return (
      showCommandPalette() ||
      showAddModal() ||
      applyTarget().open ||
      showEffortModal() ||
      showSettingsModal() ||
      showGlossaryModal() ||
      quickSwapJob() !== null ||
      intelJob() !== null
    );
  }

  function closeTopOverlay() {
    if (showCommandPalette()) setShowCommandPalette(false);
    else if (intelJob()) setIntelJob(null);
    else if (quickSwapJob()) setQuickSwapJob(null);
    else if (applyTarget().open) setApplyTarget({ open: false, job: null });
    else if (showAddModal()) setShowAddModal(false);
    else if (showEffortModal()) setShowEffortModal(false);
    else if (showSettingsModal()) setShowSettingsModal(false);
    else if (showGlossaryModal()) setShowGlossaryModal(false);
  }

  createEffect(
    () => true,
    () => {
      const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
        return;
      }

      if (e.key === 'Escape' && openMenu() !== 'none') {
        e.preventDefault();
        setOpenMenu('none');
        return;
      }

      if (e.key === 'Escape' && anyOverlayOpen()) {
        e.preventDefault();
        closeTopOverlay();
        return;
      }

      if (anyOverlayOpen()) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setShowGlossaryModal(true);
        return;
      }

      if (activeView() !== 'queue') return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef?.focus();
        return;
      }

      const list = shownJobs();
      const current = selectedJob();
      if (list.length === 0 || !current) return;

      const idx = list.findIndex((j) => j.id === current.id);
      const key = e.key.toLowerCase();

      if (key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = list[Math.min(list.length - 1, idx + 1)];
        if (next) {
          setSelectedJobId(next.id);
          window.requestAnimationFrame(() =>
            document
              .querySelector<HTMLElement>(`[data-job-id="${CSS.escape(next.id)}"]`)
              ?.scrollIntoView({ block: 'nearest' }),
          );
        }
      } else if (key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = list[Math.max(0, idx - 1)];
        if (prev) {
          setSelectedJobId(prev.id);
          window.requestAnimationFrame(() =>
            document
              .querySelector<HTMLElement>(`[data-job-id="${CSS.escape(prev.id)}"]`)
              ?.scrollIntoView({ block: 'nearest' }),
          );
        }
      } else if (key === 's') {
        e.preventDefault();
        void handleTriage(current.id, 'Saved');
      } else if (key === 'x') {
        e.preventDefault();
        void handleTriage(current.id, 'Skip');
      } else if (key === 't') {
        e.preventDefault();
        void handleTriage(current.id, 'Todo');
      } else if (key === 'q') {
        e.preventDefault();
        setQuickSwapJob(current);
      } else if (key === 'i') {
        e.preventDefault();
        setIntelJob(current);
      } else if (key === 'a') {
        e.preventDefault();
        setApplyTarget({ open: true, job: current });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    onCleanup(() => window.removeEventListener('keydown', onKeyDown));
    },
  );

  return (
    <div class="app-shell">
      <header class="topbar">
        <div class="topbar-left">
          <h1 class="brand-title">job-workbench</h1>
          <span class="sr-only" data-testid="runtime-badge">
            {runtime()}
          </span>
          <nav class="view-tabs" aria-label="Workspace views">
            <button
              type="button"
              class={`view-tab${activeView() === 'queue' ? ' is-active' : ''}`}
              aria-current={activeView() === 'queue' ? 'page' : undefined}
              data-testid="nav-queue"
              onClick={() => setActiveView('queue')}
            >
              Queue
            </button>
            <button
              type="button"
              class={`view-tab${activeView() === 'analytics' ? ' is-active' : ''}`}
              aria-current={activeView() === 'analytics' ? 'page' : undefined}
              data-testid="nav-analytics"
              onClick={() => setActiveView('analytics')}
            >
              Applications{totalApplications() > 0 ? ` (${totalApplications()})` : ''}
            </button>
          </nav>
        </div>

        <div class="topbar-right">
          <button
            type="button"
            class="btn btn-ghost"
            data-testid="btn-command-palette"
            title="Command Palette (⌘K)"
            onClick={() => setShowCommandPalette(true)}
          >
            ⌘K
          </button>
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
          <button
            type="button"
            class="btn"
            data-testid="btn-open-glossary"
            title="Glossary & Definitions (?)"
            onClick={() => setShowGlossaryModal(true)}
          >
            Glossary
          </button>

          <div class="popover-wrap">
            <button
              type="button"
              class="btn"
              aria-haspopup="menu"
              aria-expanded={openMenu() === 'export' ? 'true' : 'false'}
              data-testid="btn-export-menu"
              onClick={() => setOpenMenu((m) => (m === 'export' ? 'none' : 'export'))}
            >
              Export ▾
            </button>
            <div
              class={`popover-menu${openMenu() === 'export' ? ' is-open' : ''}`}
              role="menu"
              aria-label="Export options"
            >
              <a
                class="popover-item"
                role="menuitem"
                data-testid="btn-export-tracker"
                href={client.trackerMdUrl()}
                download="applications.md"
                onClick={() => setOpenMenu('none')}
              >
                Export Tracker MD
              </a>
              <a
                class="popover-item"
                role="menuitem"
                data-testid="btn-export-csv"
                href={client.jobsCsvUrl()}
                download="jobs.csv"
                onClick={() => setOpenMenu('none')}
              >
                Export Jobs CSV
              </a>
            </div>
          </div>

          <span class="topbar-divider" aria-hidden="true" />

          <button
            type="button"
            class="btn btn-primary"
            data-testid="btn-open-add-job"
            onClick={() => setShowAddModal(true)}
          >
            + Add Job
          </button>

          <span class="topbar-divider" aria-hidden="true" />

          <div
            class="theme-segmented"
            role="radiogroup"
            aria-label="Color theme"
            data-testid="theme-toggle"
            data-theme-mode={theme()}
          >
            <button
              type="button"
              role="radio"
              aria-checked={theme() === 'ayu-light' ? 'true' : 'false'}
              title="Ayu Light"
              class={`theme-seg-btn${theme() === 'ayu-light' ? ' is-active' : ''}`}
              data-testid="theme-option-ayu-light"
              onClick={() => setTheme('ayu-light')}
            >
              <svg class="theme-seg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
              <span class="theme-seg-label">Light</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={theme() === 'ayu-mirage' ? 'true' : 'false'}
              title="Ayu Mirage"
              class={`theme-seg-btn${theme() === 'ayu-mirage' ? ' is-active' : ''}`}
              data-testid="theme-option-ayu-mirage"
              onClick={() => setTheme('ayu-mirage')}
            >
              <svg class="theme-seg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor" />
              </svg>
              <span class="theme-seg-label">Mirage</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={theme() === 'ayu-dark' ? 'true' : 'false'}
              title="Ayu Dark"
              class={`theme-seg-btn${theme() === 'ayu-dark' ? ' is-active' : ''}`}
              data-testid="theme-option-ayu-dark"
              onClick={() => setTheme('ayu-dark')}
            >
              <svg class="theme-seg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
              <span class="theme-seg-label">Dark</span>
            </button>
          </div>
        </div>
      </header>

      <Show
        when={activeView() === 'queue'}
        fallback={
          <ApplicationsView
            client={client}
            refreshTick={analyticsRefreshTick()}
            onOpenLogApply={() => setApplyTarget({ open: true, job: null })}
            onApplicationsChanged={() => {
              setAnalyticsRefreshTick((t) => t + 1);
              void loadApplicationCount();
              void loadCatalog(filterParams());
            }}
          />
        }
      >
        <section class="subbar" aria-label="Job filters and resumes">
        <div class="subbar-row subbar-utility">
          <div class="kpi-strip">
            <span class="kpi-item">
              Total <strong data-testid="kpi-total">{counts()?.total ?? 0}</strong>
            </span>
            <span class="kpi-item success">
              Fresh <strong data-testid="kpi-fresh">{counts()?.fresh ?? 0}</strong>
            </span>
            <span class="kpi-item warning">
              Urgent <strong data-testid="kpi-urgent">{counts()?.urgent ?? 0}</strong>
            </span>
            <span class="kpi-item accent">
              <span data-testid="kpi-hills-label">{homeLabel()}</span>{' '}
              <strong data-testid="kpi-hills">{counts()?.hills ?? 0}</strong>
            </span>
            <span class="kpi-item">
              Applied <strong data-testid="kpi-month-applied">{monthApplied()}</strong>
            </span>
          </div>

          <div class="utility-controls">
            <input
              ref={searchInputRef}
              type="search"
              class="input search-input"
              placeholder="Search jobs (/)"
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

            <Show when={resumes().length > 0}>
              <div class="popover-wrap">
                <button
                  type="button"
                  class="btn btn-sm"
                  aria-haspopup="menu"
                  aria-expanded={openMenu() === 'resumes' ? 'true' : 'false'}
                  data-testid="btn-resumes-menu"
                  onClick={() => setOpenMenu((m) => (m === 'resumes' ? 'none' : 'resumes'))}
                >
                  Resumes ({readyResumeCount()}/{resumes().length}) ▾
                </button>
                <div
                  class={`popover-menu popover-menu-wide${openMenu() === 'resumes' ? ' is-open' : ''}`}
                  role="menu"
                  aria-label="Track Resumes"
                >
                  <For each={resumes()}>
                    {(resume) => (
                      <a
                        class="popover-item resume-popover-item"
                        role="menuitem"
                        data-testid={`resume-link-${resume.key}`}
                        href={client.resumeUrl(resume.file)}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() => setOpenMenu('none')}
                      >
                        <strong class="resume-key">{resume.key}</strong>
                        <span class="resume-file">{resume.file}</span>
                        <span class={resume.exists ? 'resume-status-ready' : 'resume-status-missing'}>
                          {resume.exists ? 'PDF' : 'Missing'}
                        </span>
                      </a>
                    )}
                  </For>
                </div>
              </div>
            </Show>

            <button
              type="button"
              class="btn btn-sm"
              data-testid="btn-reset-filters"
              onClick={resetFilters}
            >
              Reset
            </button>
          </div>
        </div>

        <div class="subbar-row subbar-filters">
          <div class="pill-group">
            <span class="group-label">Sector</span>
            <For each={SECTORS}>
              {(item) => {
                const testId = item ? `filter-sector-${item}` : 'filter-sector-all';
                return (
                  <button
                    type="button"
                    class={`btn btn-pill${sector() === item ? ' btn-active' : ''}`}
                    aria-pressed={sector() === item ? 'true' : 'false'}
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

            <span class="pill-divider" aria-hidden="true" />
            <span class="group-label">Triage</span>
            <For each={TRIAGES}>
              {(item) => {
                const testId = item ? `filter-triage-${item}` : 'filter-triage-all';
                return (
                  <button
                    type="button"
                    class={`btn btn-pill${triage() === item ? ' btn-active' : ''}`}
                    aria-pressed={triage() === item ? 'true' : 'false'}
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

            <span class="pill-divider" aria-hidden="true" />
            <span class="group-label">Flags</span>
            <button
              type="button"
              class={`btn btn-pill${hills() ? ' btn-active' : ''}`}
              aria-pressed={hills() ? 'true' : 'false'}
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
              aria-pressed={metroCbd() ? 'true' : 'false'}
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
              aria-pressed={fresh() ? 'true' : 'false'}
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
              aria-pressed={urgent() ? 'true' : 'false'}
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
      </section>

      <Show when={errorMsg()}>
        {(msg) => (
          <div style={{ padding: '8px 14px 0' }}>
            <div class="error-banner">{msg()}</div>
          </div>
        )}
      </Show>

      <div class="split-workspace">
        <main class="queue-pane">
          <div class="queue-meta-bar">
            <div class="queue-meta-left">
              <span>Triage Queue</span>
              <span class="meta-count" data-testid="jobs-shown-count">
                {shownJobs().length}
                {hasMore() ? '+' : ''} shown
              </span>
            </div>
          </div>

          <div class="queue-scroll">
            <Show
              when={!(loading() && jobs().length === 0)}
              fallback={<div class="empty-state">Loading catalog...</div>}
            >
              <Show
                when={shownJobs().length > 0}
                fallback={<div class="empty-state">No jobs match the current filters.</div>}
              >
                <For each={shownJobs()}>
                  {(job) => (
                    <JobCard
                      job={job}
                      homeLabel={homeLabel()}
                      metroLabel={metroLabel()}
                      busy={busyJobId() === job.id}
                      selected={selectedJob()?.id === job.id}
                      onSelect={(target) => setSelectedJobId(target.id)}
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
          </div>
        </main>

        <JobInspector
          job={selectedJob()}
          client={client}
          profile={profile()}
          resumes={resumes()}
          homeLabel={homeLabel()}
          metroLabel={metroLabel()}
          busy={selectedJob() ? busyJobId() === selectedJob()!.id : false}
          onTriage={(id, status) => void handleTriage(id, status)}
          onLogApply={(target) => setApplyTarget({ open: true, job: target })}
          onOpenQuickSwap={(target) => setQuickSwapJob(target)}
          onOpenIntel={(target) => setIntelJob(target)}
          onIntelSaved={(updated) => {
            setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
            notify(`Saved intel for ${updated.company}`);
          }}
          onNotify={notify}
        />
      </div>
      </Show>

      <Show when={showCommandPalette()}>
        <CommandPalette
          client={client}
          jobs={jobs()}
          resumes={resumes()}
          theme={theme()}
          onClose={() => setShowCommandPalette(false)}
          onSelectJob={(job) => {
            setSelectedJobId(job.id);
            setActiveView('queue');
          }}
          onSelectView={(view) => setActiveView(view)}
          onScrape={() => void handleScrape()}
          onAddJob={() => setShowAddModal(true)}
          onEffort={() => setShowEffortModal(true)}
          onSettings={() => setShowSettingsModal(true)}
          onGlossary={() => setShowGlossaryModal(true)}
          onSelectTheme={(next) => setTheme(next)}
          onResetFilters={resetFilters}
        />
      </Show>

      <Show when={showAddModal()}>
        <AddJobModal
          client={client}
          onClose={() => setShowAddModal(false)}
          onCreated={(job) => {
            setShowAddModal(false);
            setSelectedJobId(job.id);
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
            void loadApplicationCount();
            setAnalyticsRefreshTick((n) => n + 1);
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

      <Show when={showGlossaryModal()}>
        <GlossaryModal onClose={() => setShowGlossaryModal(false)} />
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
