import { ChangeDetectionStrategy, Component, type OnInit, computed, effect, signal } from '@angular/core';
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
import { AddJobModalComponent } from './components/add-job-modal.component';
import { ApplyModalComponent } from './components/apply-modal.component';
import { EffortModalComponent } from './components/effort-modal.component';
import { IntelModalComponent } from './components/intel-modal.component';
import { JobCardComponent } from './components/job-card.component';
import { QuickSwapDrawerComponent } from './components/quick-swap-drawer.component';
import { SettingsModalComponent } from './components/settings-modal.component';

const PAGE_STEP = 50;

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    JobCardComponent,
    AddJobModalComponent,
    ApplyModalComponent,
    EffortModalComponent,
    QuickSwapDrawerComponent,
    IntelModalComponent,
    SettingsModalComponent,
  ],
  template: `
    <div class="wrap">
      <header class="card header-card">
        <div class="header-top">
          <div class="header-title-block">
            <div class="title-row">
              <h1>job-workbench</h1>
              <span class="badge badge-accent" data-testid="runtime-badge">{{ runtime() }}</span>
              <span class="badge">Angular 22</span>
            </div>
            <p class="subtitle">
              Job triage ({{ homeLabel() }} / {{ metroLabel() }}), portal lookup, effort PDF export, and Quick-Swap kit.
            </p>
          </div>

          <button
            type="button"
            role="switch"
            [attr.aria-checked]="theme() === 'dark'"
            [attr.aria-label]="theme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'"
            [attr.title]="theme() === 'dark' ? 'Dark mode (switch to light)' : 'Light mode (switch to dark)'"
            class="theme-toggle"
            data-testid="theme-toggle"
            [attr.data-theme-mode]="theme()"
            (click)="toggleTheme()"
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
          <button type="button" class="btn" data-testid="btn-refresh" (click)="refreshAll()">
            Refresh
          </button>
          <button
            type="button"
            class="btn"
            data-testid="btn-scrape"
            [disabled]="scraping()"
            (click)="handleScrape()"
          >
            {{ scraping() ? 'Scraping...' : 'Scrape SEEK' }}
          </button>
          <button
            type="button"
            class="btn btn-primary"
            data-testid="btn-open-add-job"
            (click)="showAddModal.set(true)"
          >
            Add Job
          </button>
          <button
            type="button"
            class="btn"
            data-testid="btn-open-effort"
            (click)="showEffortModal.set(true)"
          >
            Effort Report
          </button>
          <button
            type="button"
            class="btn"
            data-testid="btn-open-settings"
            (click)="showSettingsModal.set(true)"
          >
            Settings
          </button>
          <a class="btn" data-testid="btn-export-tracker" [href]="client.trackerMdUrl()" download="applications.md">
            Export Tracker MD
          </a>
          <a class="btn" data-testid="btn-export-csv" [href]="client.jobsCsvUrl()" download="jobs.csv">
            Export CSV
          </a>
        </div>

        <div class="kpi-grid">
          <div class="kpi">
            <div class="kpi-label">Total Jobs</div>
            <div class="kpi-val" data-testid="kpi-total">{{ counts()?.total ?? 0 }}</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Fresh (&le; 48h)</div>
            <div class="kpi-val success" data-testid="kpi-fresh">{{ counts()?.fresh ?? 0 }}</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Urgent</div>
            <div class="kpi-val warning" data-testid="kpi-urgent">{{ counts()?.urgent ?? 0 }}</div>
          </div>
          <div class="kpi">
            <div class="kpi-label" data-testid="kpi-hills-label">{{ homeLabel() }}</div>
            <div class="kpi-val accent" data-testid="kpi-hills">{{ counts()?.hills ?? 0 }}</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Month Applied</div>
            <div class="kpi-val" data-testid="kpi-month-applied">{{ monthApplied() }}</div>
          </div>
        </div>

        @if (resumes().length > 0) {
          <div class="resume-section">
            <div class="resume-head">
              <strong>Track Resumes</strong>
              <span class="group-label">Pre-compiled PDFs served from backend</span>
            </div>
            <div class="resume-grid">
              @for (resume of resumes(); track resume.key) {
                <div class="resume-card">
                  <div class="resume-title-row">
                    <span class="resume-title">{{ resume.key }}</span>
                    <span class="badge" [class.badge-success]="resume.exists" [class.badge-warning]="!resume.exists">
                      {{ resume.exists ? 'Ready' : 'Missing' }}
                    </span>
                  </div>
                  <p class="resume-desc">{{ resume.subtitle }}</p>
                  <div class="btn-row">
                    <a
                      class="btn"
                      [attr.data-testid]="'resume-link-' + resume.key"
                      [href]="client.resumeUrl(resume.file)"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {{ resume.file }}
                    </a>
                  </div>
                </div>
              }
            </div>
          </div>
        }
      </header>

      <section class="card toolbar" aria-label="Job filters">
        <div class="filter-row">
          <div class="pill-group">
            <span class="group-label">Sector</span>
            @for (item of sectors; track item) {
              <button
                type="button"
                class="btn btn-pill"
                [class.btn-active]="sector() === item"
                [attr.data-testid]="item ? 'filter-sector-' + item : 'filter-sector-all'"
                (click)="setSectorFilter(item)"
              >
                {{ item || 'All' }}
              </button>
            }
          </div>

          <div class="pill-group">
            <span class="group-label">Flags</span>
            <button
              type="button"
              class="btn btn-pill"
              [class.btn-active]="hills()"
              data-testid="filter-hills"
              (click)="toggleHills()"
            >
              {{ homeLabel() }} ({{ counts()?.hills ?? 0 }})
            </button>
            <button
              type="button"
              class="btn btn-pill"
              [class.btn-active]="metroCbd()"
              data-testid="filter-metroCbd"
              (click)="toggleMetroCbd()"
            >
              {{ metroLabel() }} ({{ counts()?.metroCbd ?? 0 }})
            </button>
            <button
              type="button"
              class="btn btn-pill"
              [class.btn-active]="fresh()"
              data-testid="filter-fresh"
              (click)="toggleFresh()"
            >
              Fresh ({{ counts()?.fresh ?? 0 }})
            </button>
            <button
              type="button"
              class="btn btn-pill"
              [class.btn-active]="urgent()"
              data-testid="filter-urgent"
              (click)="toggleUrgent()"
            >
              Urgent ({{ counts()?.urgent ?? 0 }})
            </button>
          </div>
        </div>

        <div class="filter-row bordered">
          <div class="pill-group">
            <span class="group-label">Triage</span>
            @for (item of triages; track item) {
              <button
                type="button"
                class="btn btn-pill"
                [class.btn-active]="triage() === item"
                [attr.data-testid]="item ? 'filter-triage-' + item : 'filter-triage-all'"
                (click)="setTriageFilter(item)"
              >
                {{ item || 'All' }}
              </button>
            }
          </div>

          <div class="btn-row">
            <input
              type="search"
              class="input"
              placeholder="Search role, company, location..."
              data-testid="filter-search"
              [value]="search()"
              (input)="onSearchInput($event)"
            />
            <select class="select" data-testid="filter-portal" [value]="portal()" (change)="onPortalChange($event)">
              <option value="">All portals</option>
              @for (p of portals(); track p) {
                <option [value]="p">{{ p }}</option>
              }
            </select>
            <select class="select" data-testid="filter-sort" [value]="sort()" (change)="onSortChange($event)">
              <option value="rating">Sort: Rating</option>
              <option value="fit">Sort: Fit Score</option>
              <option value="loc">Sort: Location</option>
              <option value="closes">Sort: Closing Soon</option>
              <option value="posted">Sort: Most Recent</option>
            </select>
            <button type="button" class="btn" data-testid="btn-reset-filters" (click)="resetFilters()">
              Reset
            </button>
            <span class="badge" data-testid="jobs-shown-count">
              {{ shownJobs().length }}{{ hasMore() ? '+' : '' }} shown
            </span>
          </div>
        </div>
      </section>

      @if (errorMsg()) {
        <div class="error-banner">{{ errorMsg() }}</div>
      }

      <main class="job-list">
        @if (loading() && jobs().length === 0) {
          <div class="card empty-state">Loading catalog...</div>
        } @else if (shownJobs().length === 0) {
          <div class="card empty-state">No jobs match the current filters.</div>
        } @else {
          @for (job of shownJobs(); track job.id) {
            <app-job-card
              [job]="job"
              [homeLabel]="homeLabel()"
              [metroLabel]="metroLabel()"
              [busy]="busyJobId() === job.id"
              (triage)="handleTriage($event.jobId, $event.status)"
              (quickSwap)="quickSwapJob.set($event)"
              (logApply)="applyTarget.set({ open: true, job: $event })"
              (intel)="intelJob.set($event)"
            />
          }
        }

        @if (hasMore()) {
          <div class="load-more-row">
            <button type="button" class="btn" data-testid="btn-load-more" (click)="loadMore()">
              Load More Jobs
            </button>
          </div>
        }
      </main>

      @if (showAddModal()) {
        <app-add-job-modal
          [client]="client"
          (closeModal)="showAddModal.set(false)"
          (created)="onJobCreated($event)"
        />
      }

      @if (applyTarget().open) {
        <app-apply-modal
          [client]="client"
          [job]="applyTarget().job"
          (closeModal)="applyTarget.set({ open: false, job: null })"
          (logged)="onApplicationLogged()"
        />
      }

      @if (showEffortModal()) {
        <app-effort-modal
          [client]="client"
          [heading]="profile()?.reportPreset?.heading"
          (closeModal)="showEffortModal.set(false)"
        />
      }

      @if (showSettingsModal()) {
        <app-settings-modal
          [client]="client"
          [profile]="profile()"
          (closeModal)="showSettingsModal.set(false)"
          (saved)="onSettingsSaved($event)"
        />
      }

      @if (quickSwapJob(); as qsJob) {
        <app-quick-swap-drawer
          [job]="qsJob"
          [profile]="profile()"
          (closeDrawer)="quickSwapJob.set(null)"
          (notify)="notify($event)"
        />
      }

      @if (intelJob(); as iJob) {
        <app-intel-modal
          [client]="client"
          [job]="iJob"
          (closeModal)="intelJob.set(null)"
          (saved)="onIntelSaved($event)"
        />
      }

      @if (toast()) {
        <div class="toast" role="status">{{ toast() }}</div>
      }
    </div>
  `,
})
export class AppComponent implements OnInit {
  protected readonly client = new WorkbenchApiClient(resolveApiBaseUrl());

  protected readonly sectors: readonly (Sector | '')[] = ['', 'Tech', 'Office Admin', 'Retail', 'Other'];
  protected readonly triages: readonly (TriageStatus | '')[] = ['', 'Todo', 'Saved', 'Skip'];

  protected readonly runtime = signal('connecting...');
  protected readonly theme = signal<'light' | 'dark'>('light');
  protected readonly jobs = signal<JobRecord[]>([]);
  protected readonly counts = signal<CatalogCounts | null>(null);
  protected readonly monthApplied = signal(0);
  protected readonly resumes = signal<ResumeFile[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMsg = signal('');
  protected readonly toast = signal('');
  protected readonly busyJobId = signal<string | null>(null);
  protected readonly scraping = signal(false);

  protected readonly sector = signal<Sector | ''>('');
  protected readonly hills = signal(false);
  protected readonly metroCbd = signal(false);
  protected readonly fresh = signal(false);
  protected readonly urgent = signal(false);
  protected readonly triage = signal<TriageStatus | ''>('');
  protected readonly portal = signal('');
  protected readonly search = signal('');
  protected readonly sort = signal<JobSort>('rating');
  protected readonly pageLimit = signal(PAGE_STEP);

  protected readonly showAddModal = signal(false);
  protected readonly applyTarget = signal<{ open: boolean; job: JobRecord | null }>({
    open: false,
    job: null,
  });
  protected readonly showEffortModal = signal(false);
  protected readonly showSettingsModal = signal(false);
  protected readonly profile = signal<ProfileResponse | null>(null);
  protected readonly quickSwapJob = signal<JobRecord | null>(null);
  protected readonly intelJob = signal<JobRecord | null>(null);

  protected readonly homeLabel = computed(() => this.profile()?.locationLabels.homeLabel || 'Local Zone');
  protected readonly metroLabel = computed(() => this.profile()?.locationLabels.metroLabel || 'Direct Transit');

  protected readonly portals = computed(() => {
    const set = new Set<string>(['SEEK']);
    for (const job of this.jobs()) {
      for (const link of job.links) {
        if (link.portal) set.add(link.portal);
      }
    }
    return [...set].sort();
  });

  protected readonly shownJobs = computed(() => this.jobs().slice(0, this.pageLimit()));
  protected readonly hasMore = computed(() => this.jobs().length > this.pageLimit());

  private readonly filterParams = computed(() => ({
    sector: this.sector() || undefined,
    hills: this.hills() || undefined,
    metroCbd: this.metroCbd() || undefined,
    fresh: this.fresh() || undefined,
    urgent: this.urgent() || undefined,
    triage: this.triage() || undefined,
    portal: this.portal() || undefined,
    search: this.search().trim() || undefined,
    sort: this.sort(),
    limit: this.pageLimit() + 1,
  }));

  private toastTimer: number | undefined;
  private catalogReqSeq = 0;

  constructor() {
    effect(() => {
      document.documentElement.setAttribute('data-theme', this.theme());
    });

    effect(() => {
      const params = this.filterParams();
      void this.loadCatalog(params);
    });
  }

  ngOnInit(): void {
    void this.loadHealth();
    void this.loadProfile();
  }

  protected notify(msg: string): void {
    this.toast.set(msg);
    if (this.toastTimer !== undefined) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => this.toast.set(''), 3200);
  }

  protected toggleTheme(): void {
    this.theme.update((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }

  protected refreshAll(): void {
    void this.loadHealth();
    void this.loadProfile();
    void this.loadCatalog(this.filterParams());
  }

  protected onSettingsSaved(updated: ProfileResponse): void {
    this.profile.set(updated);
    this.showSettingsModal.set(false);
    this.notify('Saved profile settings.');
  }

  protected async loadHealth(): Promise<void> {
    try {
      const ready = await this.client.healthReady();
      this.runtime.set(ready.runtime);
    } catch {
      this.runtime.set('offline');
    }
  }

  protected async loadProfile(): Promise<void> {
    try {
      const p = await this.client.getProfile();
      this.profile.set(p);
    } catch {
      // Fall back to default labels if /api/profile is unreachable
    }
  }

  protected async loadCatalog(params = this.filterParams()): Promise<void> {
    const reqId = ++this.catalogReqSeq;
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const data = await this.client.listJobs(params);
      if (reqId !== this.catalogReqSeq) return;
      this.jobs.set(data.jobs);
      this.counts.set(data.counts);
      this.monthApplied.set(data.monthApplied);
      this.resumes.set(data.resumes);
    } catch (err) {
      if (reqId !== this.catalogReqSeq) return;
      this.errorMsg.set(err instanceof Error ? err.message : 'Failed to load catalog');
    } finally {
      if (reqId === this.catalogReqSeq) this.loading.set(false);
    }
  }

  protected async handleTriage(jobId: string, status: TriageStatus): Promise<void> {
    this.busyJobId.set(jobId);
    try {
      await this.client.updateTriage(jobId, status);
      this.jobs.update((prev) =>
        prev.map((item) => (item.id === jobId ? { ...item, triageStatus: status } : item)),
      );
      if (this.triage() && this.triage() !== status) {
        await this.loadCatalog(this.filterParams());
      }
      this.notify(`Updated ${jobId} -> ${status}`);
    } catch (err) {
      this.notify(err instanceof Error ? err.message : 'Failed to update triage');
    } finally {
      this.busyJobId.set(null);
    }
  }

  protected async handleScrape(): Promise<void> {
    this.scraping.set(true);
    try {
      const receipt = await this.client.scrapeJobs({ sinceDays: 14, dryRun: false, company: 'SEEK' });
      this.notify(`Scrape ${receipt.status}: +${receipt.addedCount} added, ${receipt.duplicateCount} dup`);
      await this.loadCatalog(this.filterParams());
    } catch (err) {
      this.notify(err instanceof Error ? err.message : 'Scrape failed');
    } finally {
      this.scraping.set(false);
    }
  }

  protected setSectorFilter(value: Sector | ''): void {
    this.sector.set(value);
    this.pageLimit.set(PAGE_STEP);
  }

  protected setTriageFilter(value: TriageStatus | ''): void {
    this.triage.set(value);
    this.pageLimit.set(PAGE_STEP);
  }

  protected toggleHills(): void {
    this.hills.update((v) => !v);
    this.pageLimit.set(PAGE_STEP);
  }

  protected toggleMetroCbd(): void {
    this.metroCbd.update((v) => !v);
    this.pageLimit.set(PAGE_STEP);
  }

  protected toggleFresh(): void {
    this.fresh.update((v) => !v);
    this.pageLimit.set(PAGE_STEP);
  }

  protected toggleUrgent(): void {
    this.urgent.update((v) => !v);
    this.pageLimit.set(PAGE_STEP);
  }

  protected onSearchInput(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
    this.pageLimit.set(PAGE_STEP);
  }

  protected onPortalChange(event: Event): void {
    this.portal.set((event.target as HTMLSelectElement).value);
    this.pageLimit.set(PAGE_STEP);
  }

  protected onSortChange(event: Event): void {
    this.sort.set((event.target as HTMLSelectElement).value as JobSort);
    this.pageLimit.set(PAGE_STEP);
  }

  protected loadMore(): void {
    this.pageLimit.update((prev) => prev + PAGE_STEP);
  }

  protected resetFilters(): void {
    this.sector.set('');
    this.hills.set(false);
    this.metroCbd.set(false);
    this.fresh.set(false);
    this.urgent.set(false);
    this.triage.set('');
    this.portal.set('');
    this.search.set('');
    this.sort.set('rating');
    this.pageLimit.set(PAGE_STEP);
  }

  protected onJobCreated(job: JobRecord): void {
    this.showAddModal.set(false);
    this.notify(`Added ${job.company} - ${job.role}`);
    void this.loadCatalog(this.filterParams());
  }

  protected onApplicationLogged(): void {
    void this.loadCatalog(this.filterParams());
  }

  protected onIntelSaved(updated: JobRecord): void {
    this.intelJob.set(null);
    this.jobs.update((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
    this.notify(`Saved intel for ${updated.company}`);
  }
}
