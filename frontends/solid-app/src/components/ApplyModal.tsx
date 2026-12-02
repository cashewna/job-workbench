import { For, Show, createSignal } from 'solid-js';
import {
  WorkbenchApiClient,
  WorkbenchApiError,
  type ApplicationRecord,
  type JobRecord,
} from '@job-workbench/api-client';
import { useDialogFocus } from '../utils/dialogFocus.ts';

interface ApplyModalProps {
  client: WorkbenchApiClient;
  job: JobRecord | null;
  onClose: () => void;
  onLogged: (record: ApplicationRecord) => void;
}

export function ApplyModal(props: ApplyModalProps) {
  const [company, setCompany] = createSignal(props.job?.company ?? '');
  const [role, setRole] = createSignal(props.job?.role ?? '');
  const [via, setVia] = createSignal(props.job?.links[0]?.portal || 'SEEK');
  const [appliedDate, setAppliedDate] = createSignal(new Date().toISOString().slice(0, 10));
  const [status, setStatus] = createSignal('Applied');
  const [notes, setNotes] = createSignal('');
  const [files, setFiles] = createSignal<File[]>([]);
  const [result, setResult] = createSignal<ApplicationRecord | null>(null);
  const [errorMsg, setErrorMsg] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  let dialogRef: HTMLDivElement | undefined;
  useDialogFocus(() => dialogRef);

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    try {
      const fd = new FormData();
      if (props.job?.id) fd.set('jobId', props.job.id);
      fd.set('company', company().trim());
      fd.set('role', role().trim());
      fd.set('url', props.job?.links[0]?.url || '');
      fd.set('via', via().trim());
      fd.set('appliedDate', appliedDate());
      fd.set('scoreLabel', props.job ? `${props.job.rating.toFixed(1)}/5` : '');
      fd.set('status', status().trim() || 'Applied');
      fd.set('notes', notes().trim());
      for (const file of files()) {
        fd.append('evidence', file);
      }
      const created = await props.client.logApplication(fd);
      setResult(created);
      props.onLogged(created);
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
    <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div ref={dialogRef} class="modal" data-testid="modal-apply" role="dialog" aria-modal="true" aria-label="Log Application">
        <div class="modal-head">
          <div>
            <h2>Log Application + Evidence</h2>
            <p>Records application in SQLite and attaches up to 3 MiB PNG/JPG/PDF/WebP/TXT evidence.</p>
          </div>
          <button type="button" class="btn" onClick={() => props.onClose()}>
            Close
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', 'flex-direction': 'column', gap: '12px' }}>
          <div class="field-grid">
            <div class="field">
              <label for="apply-company-input">Company</label>
              <input
                id="apply-company-input"
                class="input"
                data-testid="apply-company"
                value={company()}
                onInput={(e) => setCompany(e.currentTarget.value)}
                required
              />
            </div>
            <div class="field">
              <label for="apply-role-input">Role</label>
              <input
                id="apply-role-input"
                class="input"
                data-testid="apply-role"
                value={role()}
                onInput={(e) => setRole(e.currentTarget.value)}
                required
              />
            </div>
            <div class="field">
              <label for="apply-via-input">Via</label>
              <input
                id="apply-via-input"
                class="input"
                data-testid="apply-via"
                value={via()}
                onInput={(e) => setVia(e.currentTarget.value)}
                required
              />
            </div>
            <div class="field">
              <label for="apply-date-input">Applied Date</label>
              <input
                id="apply-date-input"
                class="input"
                type="date"
                data-testid="apply-date"
                value={appliedDate()}
                onInput={(e) => setAppliedDate(e.currentTarget.value)}
                required
              />
            </div>
            <div class="field">
              <label for="apply-status-input">Status</label>
              <input
                id="apply-status-input"
                class="input"
                list="apply-status-presets"
                data-testid="apply-status"
                value={status()}
                onInput={(e) => setStatus(e.currentTarget.value)}
              />
              <datalist id="apply-status-presets">
                <option value="Applied" />
                <option value="Evaluated" />
                <option value="Screening" />
                <option value="Interview" />
                <option value="Offer" />
                <option value="Rejected" />
                <option value="Withdrawn" />
              </datalist>
            </div>
          </div>

          <div class="field">
            <label for="apply-notes-input">Notes</label>
            <textarea
              id="apply-notes-input"
              rows={2}
              data-testid="apply-notes"
              value={notes()}
              onInput={(e) => setNotes(e.currentTarget.value)}
            />
          </div>

          <div class="field">
            <label for="apply-evidence-input">Evidence Files (PNG/JPG/PDF/WebP/TXT, &lt; 3 MiB each)</label>
            <input
              id="apply-evidence-input"
              type="file"
              accept=".png,.jpg,.jpeg,.pdf,.webp,.txt"
              multiple
              data-testid="apply-evidence-files"
              onChange={(e) => setFiles(Array.from(e.currentTarget.files ?? []))}
            />
          </div>

          <Show when={errorMsg()}>
            {(msg) => <div class="error-banner">{msg()}</div>}
          </Show>

          <Show when={result()}>
            {(rec) => (
              <div class="notice-box ok" data-testid="apply-result">
                <strong>
                  Logged application #{rec().id} ({rec().evidence.length} evidence file(s))
                </strong>
                <Show when={rec().evidence.length > 0}>
                  <div class="btn-row">
                    <For each={rec().evidence}>
                      {(ev) => (
                        <a
                          href={props.client.evidenceUrl(rec().id, ev.filename)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {ev.filename}
                        </a>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            )}
          </Show>

          <div class="modal-foot">
            <span class="group-label">{files().length} file(s) selected</span>
            <div class="btn-row">
              <button type="button" class="btn" onClick={() => props.onClose()}>
                Close
              </button>
              <button
                type="submit"
                class="btn btn-success"
                data-testid="btn-submit-apply"
                disabled={busy() || result() !== null}
              >
                {busy() ? 'Submitting...' : result() ? 'Logged' : 'Submit Application'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
