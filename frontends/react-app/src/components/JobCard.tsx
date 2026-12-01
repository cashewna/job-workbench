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

export function JobCard({ job, homeLabel = 'Local Zone', metroLabel = 'Direct Transit', busy, onTriage, onQuickSwap, onLogApply, onIntel }: JobCardProps) {
  const scoreClass = job.rating >= 7 ? 'high' : job.rating >= 4 ? 'mid' : '';
  const primaryLink = job.links[0]?.url;

  return (
    <article
      className={`card job-card${job.triageStatus === 'Skip' ? ' is-skipped' : ''}`}
      data-testid="job-card"
      data-job-id={job.id}
    >
      <div className="job-main">
        <div className={`score-box ${scoreClass}`}>
          <div className="score-val">{job.rating.toFixed(1)}</div>
          <div className="score-sub">
            F{job.fitScore.toFixed(1)} · L{job.locScore.toFixed(1)}
          </div>
        </div>

        <div className="job-body">
          <div className="job-title-row">
            <h3 className="job-title">
              {primaryLink ? (
                <a href={primaryLink} target="_blank" rel="noreferrer">
                  {job.role}
                </a>
              ) : (
                job.role
              )}
            </h3>
            <span className="badge badge-accent">{job.sector}</span>
            {job.fresh ? <span className="badge badge-success">Fresh</span> : null}
            {job.urgent ? <span className="badge badge-warning">Urgent</span> : null}
            {job.trackerStatus ? <span className="badge">{job.trackerStatus}</span> : null}
          </div>

          <div className="job-meta">
            <strong>{job.company}</strong>
            <span>·</span>
            <span>{job.location}</span>
            {job.hills ? <span className="badge badge-success">{homeLabel}</span> : null}
            {!job.hills && job.metroCbd ? <span className="badge">{metroLabel}</span> : null}
            {job.salary ? (
              <>
                <span>·</span>
                <span>{job.salary}</span>
              </>
            ) : null}
            {job.workType ? (
              <>
                <span>·</span>
                <span>{job.workType}</span>
              </>
            ) : null}
          </div>

          {job.note ? <p className="job-note">{job.note}</p> : null}

          <div className="badge-row">
            <span className="badge">{job.resumeTrack}</span>
            <span className="badge">CL: {job.clMode}</span>
            {job.timing ? <span className="badge">{job.timing}</span> : null}
            {job.licenceRisk ? <span className="badge badge-warning">Licence check</span> : null}
            {job.links.map((link) => (
              <a
                key={link.url}
                className="badge"
                href={link.url}
                target="_blank"
                rel="noreferrer"
              >
                {link.portal || link.label}
              </a>
            ))}
          </div>
        </div>
      </div>

      <div className="job-actions">
        <div className="btn-row" role="group" aria-label="Triage status">
          {TRIAGE_OPTIONS.map((status) => {
            const active = job.triageStatus === status;
            return (
              <button
                key={status}
                type="button"
                className={`btn${active ? ' btn-active' : ''}`}
                data-testid={`triage-${status}`}
                aria-pressed={active}
                disabled={busy}
                onClick={() => onTriage(job.id, status)}
              >
                {status}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="btn"
          data-testid="btn-quick-swap"
          onClick={() => onQuickSwap(job)}
        >
          Quick-Swap
        </button>
        <button
          type="button"
          className="btn btn-primary"
          data-testid="btn-log-apply"
          onClick={() => onLogApply(job)}
        >
          Log Apply
        </button>
        <button
          type="button"
          className="btn"
          data-testid="btn-intel"
          onClick={() => onIntel(job)}
        >
          Intel
        </button>
      </div>
    </article>
  );
}
