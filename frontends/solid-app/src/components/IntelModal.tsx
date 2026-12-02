import { Show, createSignal } from 'solid-js';
import {
  WorkbenchApiClient,
  type JobRecord,
} from '@job-workbench/api-client';
import { useDialogFocus } from '../utils/dialogFocus.ts';

interface IntelModalProps {
  client: WorkbenchApiClient;
  job: JobRecord;
  onClose: () => void;
  onSaved: (updated: JobRecord) => void;
}

export function IntelModal(props: IntelModalProps) {
  const [salaryLabel, setSalaryLabel] = createSignal(props.job.salary || '');
  const [jdSummary, setJdSummary] = createSignal(props.job.note || '');
  const [fitScoreOvr, setFitScoreOvr] = createSignal(String(props.job.fitScore));
  const [errorMsg, setErrorMsg] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  let dialogRef: HTMLDivElement | undefined;
  useDialogFocus(() => dialogRef);

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    try {
      const parsedFit = fitScoreOvr().trim() === '' ? null : Number(fitScoreOvr());
      const updated = await props.client.upsertIntel(props.job.id, {
        salaryLabel: salaryLabel().trim(),
        jdSummary: jdSummary().trim(),
        fitScoreOvr: parsedFit !== null && Number.isFinite(parsedFit) ? parsedFit : null,
        source: 'workbench-ui',
      });
      props.onSaved(updated);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save intel');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div ref={dialogRef} class="modal" data-testid="modal-intel" role="dialog" aria-modal="true" aria-label="JD Intelligence">
        <div class="modal-head">
          <div>
            <h2>JD Intelligence & Score Override</h2>
            <p>
              {props.job.company} · {props.job.role} ({props.job.id})
            </p>
          </div>
          <button type="button" class="btn" onClick={() => props.onClose()}>
            Close
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', 'flex-direction': 'column', gap: '12px' }}>
          <div class="field-grid">
            <div class="field">
              <label for="intel-salary-input">Salary Label</label>
              <input
                id="intel-salary-input"
                class="input"
                data-testid="intel-salary"
                value={salaryLabel()}
                onInput={(e) => setSalaryLabel(e.currentTarget.value)}
              />
            </div>
            <div class="field">
              <label for="intel-fit-input">Fit Score Override (1.2-5.0)</label>
              <input
                id="intel-fit-input"
                class="input"
                type="number"
                step="0.1"
                min="1.2"
                max="5"
                data-testid="intel-fit-ovr"
                value={fitScoreOvr()}
                onInput={(e) => setFitScoreOvr(e.currentTarget.value)}
              />
            </div>
          </div>

          <div class="field">
            <label for="intel-summary-input">JD Summary</label>
            <textarea
              id="intel-summary-input"
              rows={4}
              data-testid="intel-summary"
              value={jdSummary()}
              onInput={(e) => setJdSummary(e.currentTarget.value)}
            />
          </div>

          <Show when={errorMsg()}>
            {(msg) => <div class="error-banner">{msg()}</div>}
          </Show>

          <div class="modal-foot">
            <span class="group-label">Recomputes composite score on backend save.</span>
            <div class="btn-row">
              <button type="button" class="btn" onClick={() => props.onClose()}>
                Cancel
              </button>
              <button type="submit" class="btn btn-primary" data-testid="btn-save-intel" disabled={busy()}>
                Save Intel
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
