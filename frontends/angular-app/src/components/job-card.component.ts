import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { JobRecord, TriageStatus } from '@job-workbench/api-client';

@Component({
  selector: 'app-job-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article
      class="card job-card"
      [class.is-skipped]="job().triageStatus === 'Skip'"
      data-testid="job-card"
      [attr.data-job-id]="job().id"
    >
      <div class="job-main">
        <div class="score-box" [class.high]="job().rating >= 7" [class.mid]="job().rating >= 4 && job().rating < 7">
          <div class="score-val">{{ job().rating.toFixed(1) }}</div>
          <div class="score-sub">F{{ job().fitScore.toFixed(1) }} · L{{ job().locScore.toFixed(1) }}</div>
        </div>

        <div class="job-body">
          <div class="job-title-row">
            <h3 class="job-title">
              @if (primaryLink(); as href) {
                <a [href]="href" target="_blank" rel="noreferrer">{{ job().role }}</a>
              } @else {
                {{ job().role }}
              }
            </h3>
            <span class="badge badge-accent">{{ job().sector }}</span>
            @if (job().fresh) {
              <span class="badge badge-success">Fresh</span>
            }
            @if (job().urgent) {
              <span class="badge badge-warning">Urgent</span>
            }
            @if (job().trackerStatus) {
              <span class="badge">{{ job().trackerStatus }}</span>
            }
          </div>

          <div class="job-meta">
            <strong>{{ job().company }}</strong>
            <span>·</span>
            <span>{{ job().location }}</span>
            @if (job().hills) {
              <span class="badge badge-success">{{ homeLabel() }}</span>
            }
            @if (!job().hills && job().metroCbd) {
              <span class="badge">{{ metroLabel() }}</span>
            }
            @if (job().salary) {
              <span>·</span>
              <span>{{ job().salary }}</span>
            }
            @if (job().workType) {
              <span>·</span>
              <span>{{ job().workType }}</span>
            }
          </div>

          @if (job().note) {
            <p class="job-note">{{ job().note }}</p>
          }

          <div class="badge-row">
            <span class="badge">{{ job().resumeTrack }}</span>
            <span class="badge">CL: {{ job().clMode }}</span>
            @if (job().timing) {
              <span class="badge">{{ job().timing }}</span>
            }
            @if (job().licenceRisk) {
              <span class="badge badge-warning">Licence check</span>
            }
            @for (link of job().links; track link.url) {
              <a class="badge" [href]="link.url" target="_blank" rel="noreferrer">
                {{ link.portal || link.label }}
              </a>
            }
          </div>
        </div>
      </div>

      <div class="job-actions">
        <div class="btn-row" role="group" aria-label="Triage status">
          @for (status of triageOptions; track status) {
            <button
              type="button"
              class="btn"
              [class.btn-active]="job().triageStatus === status"
              [attr.data-testid]="'triage-' + status"
              [attr.aria-pressed]="job().triageStatus === status"
              [disabled]="busy()"
              (click)="triage.emit({ jobId: job().id, status })"
            >
              {{ status }}
            </button>
          }
        </div>

        <button type="button" class="btn" data-testid="btn-quick-swap" (click)="quickSwap.emit(job())">
          Quick-Swap
        </button>
        <button type="button" class="btn btn-primary" data-testid="btn-log-apply" (click)="logApply.emit(job())">
          Log Apply
        </button>
        <button type="button" class="btn" data-testid="btn-intel" (click)="intel.emit(job())">
          Intel
        </button>
      </div>
    </article>
  `,
})
export class JobCardComponent {
  readonly job = input.required<JobRecord>();
  readonly homeLabel = input('Local Zone');
  readonly metroLabel = input('Direct Transit');
  readonly busy = input(false);

  readonly triage = output<{ jobId: string; status: TriageStatus }>();
  readonly quickSwap = output<JobRecord>();
  readonly logApply = output<JobRecord>();
  readonly intel = output<JobRecord>();

  protected readonly triageOptions: readonly TriageStatus[] = ['Todo', 'Saved', 'Skip'];
  protected readonly primaryLink = computed(() => this.job().links[0]?.url ?? '');
}
