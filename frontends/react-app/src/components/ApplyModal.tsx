import { useState, type FormEvent } from 'react';
import {
  WorkbenchApiClient,
  WorkbenchApiError,
  type ApplicationRecord,
  type JobRecord,
} from '@job-workbench/api-client';

interface ApplyModalProps {
  client: WorkbenchApiClient;
  job: JobRecord | null;
  onClose: () => void;
  onLogged: (record: ApplicationRecord) => void;
}

export function ApplyModal({ client, job, onClose, onLogged }: ApplyModalProps) {
  const [company, setCompany] = useState(job?.company ?? '');
  const [role, setRole] = useState(job?.role ?? '');
  const [via, setVia] = useState(job?.links[0]?.portal || 'SEEK');
  const [appliedDate, setAppliedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState('Applied');
  const [notes, setNotes] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [result, setResult] = useState<ApplicationRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    try {
      const fd = new FormData();
      if (job?.id) fd.set('jobId', job.id);
      fd.set('company', company.trim());
      fd.set('role', role.trim());
      fd.set('url', job?.links[0]?.url || '');
      fd.set('via', via.trim());
      fd.set('appliedDate', appliedDate);
      fd.set('scoreLabel', job ? `${job.rating.toFixed(1)}/10` : '');
      fd.set('status', status.trim() || 'Applied');
      fd.set('notes', notes.trim());
      for (const file of files) {
        fd.append('evidence', file);
      }
      const created = await client.logApplication(fd);
      setResult(created);
      onLogged(created);
    } catch (err) {
      if (err instanceof WorkbenchApiError) {
        setErrorMsg(`${err.code}: ${err.message}`);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to log application');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" data-testid="modal-apply" role="dialog" aria-modal="true" aria-label="Log Application">
        <div className="modal-head">
          <div>
            <h2>Log Application + Evidence</h2>
            <p>Records application in SQLite and attaches up to 3 MiB PNG/JPG/PDF/WebP/TXT evidence.</p>
          </div>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div className="field-grid">
            <div className="field">
              <label htmlFor="apply-company-input">Company</label>
              <input
                id="apply-company-input"
                className="input"
                data-testid="apply-company"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="apply-role-input">Role</label>
              <input
                id="apply-role-input"
                className="input"
                data-testid="apply-role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="apply-via-input">Via</label>
              <input
                id="apply-via-input"
                className="input"
                data-testid="apply-via"
                value={via}
                onChange={(e) => setVia(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="apply-date-input">Applied Date</label>
              <input
                id="apply-date-input"
                className="input"
                type="date"
                data-testid="apply-date"
                value={appliedDate}
                onChange={(e) => setAppliedDate(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="apply-status-input">Status</label>
              <input
                id="apply-status-input"
                className="input"
                data-testid="apply-status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="apply-notes-input">Notes</label>
            <textarea
              id="apply-notes-input"
              rows={2}
              data-testid="apply-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="apply-evidence-input">Evidence Files (PNG/JPG/PDF/WebP/TXT, &lt; 3 MiB each)</label>
            <input
              id="apply-evidence-input"
              type="file"
              multiple
              data-testid="apply-evidence-files"
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            />
          </div>

          {errorMsg ? <div className="error-banner">{errorMsg}</div> : null}

          {result ? (
            <div className="notice-box ok" data-testid="apply-result">
              <strong>
                Logged application #{result.id} ({result.evidence.length} evidence file(s))
              </strong>
              {result.evidence.length > 0 ? (
                <div className="btn-row">
                  {result.evidence.map((ev) => (
                    <a
                      key={ev.id}
                      href={client.evidenceUrl(result.id, ev.filename)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {ev.filename}
                    </a>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="modal-foot">
            <span className="group-label">{files.length} file(s) selected</span>
            <div className="btn-row">
              <button type="button" className="btn" onClick={onClose}>
                Close
              </button>
              <button type="submit" className="btn btn-success" data-testid="btn-submit-apply" disabled={busy}>
                Submit Application
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
