import { useState, type FormEvent } from 'react';
import {
  WorkbenchApiClient,
  type JobRecord,
} from '@job-workbench/api-client';

interface IntelModalProps {
  client: WorkbenchApiClient;
  job: JobRecord;
  onClose: () => void;
  onSaved: (updated: JobRecord) => void;
}

export function IntelModal({ client, job, onClose, onSaved }: IntelModalProps) {
  const [salaryLabel, setSalaryLabel] = useState(job.salary || '');
  const [jdSummary, setJdSummary] = useState('');
  const [fitScoreOvr, setFitScoreOvr] = useState(String(job.fitScore));
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    try {
      const parsedFit = fitScoreOvr.trim() === '' ? null : Number(fitScoreOvr);
      const updated = await client.upsertIntel(job.id, {
        salaryLabel: salaryLabel.trim(),
        jdSummary: jdSummary.trim(),
        fitScoreOvr: parsedFit !== null && Number.isFinite(parsedFit) ? parsedFit : null,
        source: 'workbench-ui',
      });
      onSaved(updated);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save intel');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" data-testid="modal-intel" role="dialog" aria-modal="true" aria-label="JD Intelligence">
        <div className="modal-head">
          <div>
            <h2>JD Intelligence & Score Override</h2>
            <p>
              {job.company} · {job.role} ({job.id})
            </p>
          </div>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div className="field-grid">
            <div className="field">
              <label htmlFor="intel-salary-input">Salary Label</label>
              <input
                id="intel-salary-input"
                className="input"
                data-testid="intel-salary"
                value={salaryLabel}
                onChange={(e) => setSalaryLabel(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="intel-fit-input">Fit Score Override (1.2-5.0)</label>
              <input
                id="intel-fit-input"
                className="input"
                type="number"
                step="0.1"
                min="1.2"
                max="5"
                data-testid="intel-fit-ovr"
                value={fitScoreOvr}
                onChange={(e) => setFitScoreOvr(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="intel-summary-input">JD Summary</label>
            <textarea
              id="intel-summary-input"
              rows={4}
              data-testid="intel-summary"
              value={jdSummary}
              onChange={(e) => setJdSummary(e.target.value)}
            />
          </div>

          {errorMsg ? <div className="error-banner">{errorMsg}</div> : null}

          <div className="modal-foot">
            <span className="group-label">Recomputes composite score on backend save.</span>
            <div className="btn-row">
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" data-testid="btn-save-intel" disabled={busy}>
                Save Intel
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
