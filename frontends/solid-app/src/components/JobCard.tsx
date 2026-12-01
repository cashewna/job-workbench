import { For, Show } from 'solid-js';
import type { JobRecord, TriageStatus } from '@job-workbench/api-client';

interface JobCardProps {
  job: JobRecord;
  homeLabel?: string;
  metroLabel?: string;
  busy?: boolean;
  selected?: boolean;
  onSelect?: (job: JobRecord) => void;
  onTriage: (jobId: string, status: TriageStatus) => void;
  onQuickSwap: (job: JobRecord) => void;
  onLogApply: (job: JobRecord) => void;
  onIntel: (job: JobRecord) => void;
}

const TRIAGE_OPTIONS: readonly TriageStatus[] = ['Todo', 'Saved', 'Skip'];

export function JobCard(props: JobCardProps) {
  const scoreClass = () =>
    props.job.rating >= 4.4 ? 'high' : props.job.rating >= 3.8 ? 'mid' : 'low';
  const fitBarWidth = () => `${Math.max(0, Math.min(100, (props.job.fitScore / 5) * 100))}%`;
  const primaryLink = () => props.job.links[0]?.url;

  return (
    <article
      class={`job-card${props.selected ? ' is-selected' : ''}${props.job.triageStatus === 'Skip' ? ' is-skipped' : ''}`}
      data-testid="job-card"
      data-job-id={props.job.id}
      onClick={() => props.onSelect?.(props.job)}
    >
      <div class={`score-box ${scoreClass()}`}>
        <div class="score-val">{props.job.rating.toFixed(1)}</div>
        <div class="score-sub">
          F{props.job.fitScore.toFixed(1)} · L{props.job.locScore.toFixed(1)}
        </div>
        <div class="score-bar" aria-hidden="true">
          <i style={{ width: fitBarWidth() }} />
        </div>
      </div>

      <div class="job-body">
        <div class="job-title-row">
          <h3 class="job-title">
            <Show when={primaryLink()} fallback={props.job.role}>
              {(href) => (
                <a
                  href={href()}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                >
                  {props.job.role}
                </a>
              )}
            </Show>
          </h3>
          <span class="badge badge-accent">{props.job.sector}</span>
          <Show when={props.job.fresh}>
            <span class="badge badge-success">Fresh</span>
          </Show>
          <Show when={props.job.urgent}>
            <span class="badge badge-warning">Urgent</span>
          </Show>
          <Show when={props.job.trackerStatus}>
            {(status) => <span class="badge">{status()}</span>}
          </Show>
        </div>

        <div class="job-meta-primary">
          <strong>{props.job.company}</strong>
          <span class="meta-sep" aria-hidden="true">·</span>
          <span>{props.job.location}</span>
          <Show when={props.job.hills}>
            <span class="badge badge-success">{props.homeLabel || 'Local Zone'}</span>
          </Show>
          <Show when={!props.job.hills && props.job.metroCbd}>
            <span class="badge">{props.metroLabel || 'Direct Transit'}</span>
          </Show>
        </div>

        <Show when={props.job.salary || props.job.workType}>
          <div class="job-meta-secondary">
            <Show when={props.job.salary}>
              {(sal) => <span class="meta-pay">{sal()}</span>}
            </Show>
            <Show when={props.job.salary && props.job.workType}>
              <span class="meta-sep" aria-hidden="true">·</span>
            </Show>
            <Show when={props.job.workType}>
              {(wt) => <span>{wt()}</span>}
            </Show>
          </div>
        </Show>

        <Show when={props.job.note}>
          {(note) => <p class="job-note">{note()}</p>}
        </Show>

        <div class="job-card-foot">
          <div class="badge-row">
            <span class="badge">{props.job.resumeTrack}</span>
            <Show when={props.job.licenceRisk}>
              <span class="badge badge-warning">Licence</span>
            </Show>
            <For each={props.job.links}>
              {(link) => (
                <a
                  class="badge"
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                >
                  {link.portal || link.label}
                </a>
              )}
            </For>
            <Show when={props.job.timing}>
              {(timing) => <span class="meta-quiet">{timing()}</span>}
            </Show>
          </div>

          <div class="job-actions" onClick={(e) => e.stopPropagation()}>
            <div class="seg-triage" role="group" aria-label="Triage status">
              <For each={TRIAGE_OPTIONS}>
                {(status) => {
                  const active = () => props.job.triageStatus === status;
                  return (
                    <button
                      type="button"
                      class={active() ? 'btn-active' : ''}
                      data-testid={`triage-${status}`}
                      aria-pressed={active() ? 'true' : 'false'}
                      disabled={props.busy}
                      onClick={() => props.onTriage(props.job.id, status)}
                    >
                      {status}
                    </button>
                  );
                }}
              </For>
            </div>

            <button
              type="button"
              class="btn btn-xs btn-ghost"
              data-testid="btn-quick-swap"
              onClick={() => props.onQuickSwap(props.job)}
            >
              Quick-Swap
            </button>
            <button
              type="button"
              class="btn btn-xs btn-ghost"
              data-testid="btn-intel"
              onClick={() => props.onIntel(props.job)}
            >
              Intel
            </button>
            <button
              type="button"
              class="btn btn-xs btn-primary"
              data-testid="btn-log-apply"
              onClick={() => props.onLogApply(props.job)}
            >
              Log Apply
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
