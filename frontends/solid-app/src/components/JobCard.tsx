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

function formatTrackerStatus(
  status: string,
  trackerNum?: number | null,
): { label: string; title: string; tone: 'applied' | 'reviewed' } {
  const numPart = trackerNum ? ` #${trackerNum}` : '';
  const lower = status.toLowerCase();
  if (lower === 'applied') {
    return {
      label: `Applied${numPart}`,
      title: `Logged in Application Tracker${numPart} as Applied`,
      tone: 'applied',
    };
  }
  if (lower === 'evaluated') {
    return {
      label: `Tracker${numPart}: Evaluated`,
      title: `In Application Tracker${numPart} — reviewed/evaluated, not yet applied`,
      tone: 'reviewed',
    };
  }
  return {
    label: `Tracker${numPart}: ${status}`,
    title: `Application Tracker${numPart} status: ${status}`,
    tone: 'reviewed',
  };
}

export function JobCard(props: JobCardProps) {
  const scoreClass = () =>
    props.job.rating >= 4.4 ? 'high' : props.job.rating >= 3.8 ? 'mid' : 'low';
  const primaryLink = () => props.job.links[0]?.url;

  return (
    <article
      class={`job-card${props.selected ? ' is-selected' : ''}${props.job.triageStatus === 'Skip' ? ' is-skipped' : ''}`}
      data-testid="job-card"
      data-job-id={props.job.id}
      tabindex={0}
      aria-selected={props.selected ? 'true' : 'false'}
      onClick={() => props.onSelect?.(props.job)}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          props.onSelect?.(props.job);
        }
      }}
    >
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
          <Show when={props.job.urgent}>
            <span class="tag tag-warn">Urgent</span>
          </Show>
          <Show when={props.job.fresh}>
            <span class="tag tag-fresh">Fresh</span>
          </Show>
          <Show when={props.job.trackerStatus}>
            {(status) => {
              const t = () => formatTrackerStatus(status(), props.job.trackerNum);
              return (
                <span
                  class={`tag ${t().tone === 'applied' ? 'tag-applied' : 'tag-tracker'}`}
                  title={t().title}
                >
                  {t().label}
                </span>
              );
            }}
          </Show>
        </div>

        <div class="job-meta-primary">
          <strong>{props.job.company}</strong>
          <span class="meta-sep" aria-hidden="true">·</span>
          <span>{props.job.location}</span>
          <Show when={props.job.hills}>
            <span class="meta-sep" aria-hidden="true">·</span>
            <span class="meta-local">{props.homeLabel || 'Local Zone'}</span>
          </Show>
          <Show when={!props.job.hills && props.job.metroCbd}>
            <span class="meta-sep" aria-hidden="true">·</span>
            <span>{props.metroLabel || 'Direct Transit'}</span>
          </Show>
          <span class="meta-sep" aria-hidden="true">·</span>
          <span>{props.job.sector}</span>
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
          <div class="card-meta-foot">
            <span class="meta-quiet">{props.job.resumeTrack}</span>
            <For each={props.job.links}>
              {(link) => (
                <a
                  class="meta-link"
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
            <Show when={props.job.licenceRisk}>
              <span
                class="tag tag-warn"
                title="Job listing mentions a driver's licence or vehicle requirement — flag for public-transit commuters"
              >
                Licence
              </span>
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
              class="btn btn-xs"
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
