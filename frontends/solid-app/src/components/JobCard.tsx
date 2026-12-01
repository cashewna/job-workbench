import { For, Show } from 'solid-js';
import type { JobRecord, TriageStatus } from '@job-workbench/api-client';

interface JobCardProps {
  job: JobRecord;
  homeLabel?: string;
  metroLabel?: string;
  busy?: boolean;
  onTriage: (jobId: string, status: TriageStatus) => void;
  onQuickSwap: (job: JobRecord) => void;
  onLogApply: (job: JobRecord) => void;
  onIntel: (job: JobRecord) => void;
}

const TRIAGE_OPTIONS: readonly TriageStatus[] = ['Todo', 'Saved', 'Skip'];

export function JobCard(props: JobCardProps) {
  const scoreClass = () => (props.job.rating >= 7 ? 'high' : props.job.rating >= 4 ? 'mid' : '');
  const primaryLink = () => props.job.links[0]?.url;

  return (
    <article
      class={`card job-card${props.job.triageStatus === 'Skip' ? ' is-skipped' : ''}`}
      data-testid="job-card"
      data-job-id={props.job.id}
    >
      <div class="job-main">
        <div class={`score-box ${scoreClass()}`}>
          <div class="score-val">{props.job.rating.toFixed(1)}</div>
          <div class="score-sub">
            F{props.job.fitScore.toFixed(1)} · L{props.job.locScore.toFixed(1)}
          </div>
        </div>

        <div class="job-body">
          <div class="job-title-row">
            <h3 class="job-title">
              <Show when={primaryLink()} fallback={props.job.role}>
                {(href) => (
                  <a href={href()} target="_blank" rel="noreferrer">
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

          <div class="job-meta">
            <strong>{props.job.company}</strong>
            <span>·</span>
            <span>{props.job.location}</span>
            <Show when={props.job.hills}>
              <span class="badge badge-success">{props.homeLabel || 'Local Zone'}</span>
            </Show>
            <Show when={!props.job.hills && props.job.metroCbd}>
              <span class="badge">{props.metroLabel || 'Direct Transit'}</span>
            </Show>
            <Show when={props.job.salary}>
              {(sal) => (
                <>
                  <span>·</span>
                  <span>{sal()}</span>
                </>
              )}
            </Show>
            <Show when={props.job.workType}>
              {(wt) => (
                <>
                  <span>·</span>
                  <span>{wt()}</span>
                </>
              )}
            </Show>
          </div>

          <Show when={props.job.note}>
            {(note) => <p class="job-note">{note()}</p>}
          </Show>

          <div class="badge-row">
            <span class="badge">{props.job.resumeTrack}</span>
            <span class="badge">CL: {props.job.clMode}</span>
            <Show when={props.job.timing}>
              {(timing) => <span class="badge">{timing()}</span>}
            </Show>
            <Show when={props.job.licenceRisk}>
              <span class="badge badge-warning">Licence check</span>
            </Show>
            <For each={props.job.links}>
              {(link) => (
                <a class="badge" href={link.url} target="_blank" rel="noreferrer">
                  {link.portal || link.label}
                </a>
              )}
            </For>
          </div>
        </div>
      </div>

      <div class="job-actions">
        <div class="btn-row" role="group" aria-label="Triage status">
          <For each={TRIAGE_OPTIONS}>
            {(status) => {
              const active = () => props.job.triageStatus === status;
              return (
                <button
                  type="button"
                  class={`btn${active() ? ' btn-active' : ''}`}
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
          class="btn"
          data-testid="btn-quick-swap"
          onClick={() => props.onQuickSwap(props.job)}
        >
          Quick-Swap
        </button>
        <button
          type="button"
          class="btn btn-primary"
          data-testid="btn-log-apply"
          onClick={() => props.onLogApply(props.job)}
        >
          Log Apply
        </button>
        <button
          type="button"
          class="btn"
          data-testid="btn-intel"
          onClick={() => props.onIntel(props.job)}
        >
          Intel
        </button>
      </div>
    </article>
  );
}
