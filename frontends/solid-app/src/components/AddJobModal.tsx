import { Show, createSignal } from 'solid-js';
import {
  WorkbenchApiClient,
  WorkbenchApiError,
  type JdIntelPayload,
  type JobRecord,
} from '@job-workbench/api-client';
import { useDialogFocus } from '../utils/dialogFocus.ts';

interface AddJobModalProps {
  client: WorkbenchApiClient;
  onClose: () => void;
  onCreated: (job: JobRecord) => void;
}

export function AddJobModal(props: AddJobModalProps) {
  const [url, setUrl] = createSignal('');
  const [company, setCompany] = createSignal('');
  const [role, setRole] = createSignal('');
  const [location, setLocation] = createSignal('');
  const [workType, setWorkType] = createSignal('');
  const [postedDate, setPostedDate] = createSignal('');
  const [intel, setIntel] = createSignal<JdIntelPayload | undefined>(undefined);
  const [lookupMsg, setLookupMsg] = createSignal('');
  const [errorMsg, setErrorMsg] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  let dialogRef: HTMLDivElement | undefined;
  useDialogFocus(() => dialogRef);

  async function handleLookup() {
    if (!url().trim()) {
      setLookupMsg('Enter a job URL first.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setLookupMsg('Looking up metadata...');
    try {
      const res = await props.client.lookupJob(url().trim());
      if (res.canonicalUrl) setUrl(res.canonicalUrl);
      if (res.company) setCompany(res.company);
      if (res.role) setRole(res.role);
      if (res.location) setLocation(res.location);
      if (res.workType) setWorkType(res.workType);
      if (res.postedDate) setPostedDate(res.postedDate);
      if (res.fetched) {
        setIntel({
          salaryLabel: res.salaryLabel || '',
          teaser: res.teaser || '',
          bulletPoints: res.bulletPoints ?? [],
          classification: res.classification || '',
          subclassification: res.subclassification || '',
          workArrangement: res.workArrangement || '',
          locationLabel: res.location || '',
          source: res.source || 'lookup',
        });
        setLookupMsg(`Fetched (${res.source || res.portal}) · ${res.company || ''} - ${res.role || ''}`);
      } else {
        setLookupMsg(`Lookup fallback (${res.reason || 'no metadata'}): fill fields manually.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lookup failed';
      setLookupMsg(`Lookup error: ${msg}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    try {
      const created = await props.client.addJob({
        url: url().trim(),
        company: company().trim(),
        role: role().trim(),
        location: location().trim() || undefined,
        workType: workType().trim() || undefined,
        postedDate: postedDate().trim() || undefined,
        intel: intel(),
      });
      props.onCreated(created);
    } catch (err) {
      if (err instanceof WorkbenchApiError) {
        const suffix = err.existingJobId ? ` (existing: ${err.existingJobId})` : '';
        setErrorMsg(`${err.code}: ${err.message}${suffix}`);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to add job');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div ref={dialogRef} class="modal" data-testid="modal-add-job" role="dialog" aria-modal="true" aria-label="Add Job">
        <div class="modal-head">
          <div>
            <h2>Add Job / SEEK Lookup</h2>
            <p>Paste a SEEK or career URL to pre-fill via backend lookup, then deduplicate and score.</p>
          </div>
          <button type="button" class="btn" onClick={() => props.onClose()}>
            Close
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', 'flex-direction': 'column', gap: '12px' }}>
          <div class="field">
            <label for="add-url-input">Job URL</label>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                id="add-url-input"
                class="input"
                style={{ flex: 1 }}
                data-testid="add-url"
                placeholder="https://www.seek.com.au/job/..."
                value={url()}
                onInput={(e) => setUrl(e.currentTarget.value)}
                required
              />
              <button
                type="button"
                class="btn"
                data-testid="btn-lookup-url"
                disabled={busy()}
                onClick={() => void handleLookup()}
              >
                Lookup
              </button>
            </div>
            <Show when={lookupMsg()}>
              {(msg) => (
                <div class="notice-box" data-testid="lookup-status">
                  {msg()}
                </div>
              )}
            </Show>
          </div>

          <div class="field-grid">
            <div class="field">
              <label for="add-company-input">Company</label>
              <input
                id="add-company-input"
                class="input"
                data-testid="add-company"
                value={company()}
                onInput={(e) => setCompany(e.currentTarget.value)}
                required
              />
            </div>
            <div class="field">
              <label for="add-role-input">Role</label>
              <input
                id="add-role-input"
                class="input"
                data-testid="add-role"
                value={role()}
                onInput={(e) => setRole(e.currentTarget.value)}
                required
              />
            </div>
            <div class="field">
              <label for="add-location-input">Location</label>
              <input
                id="add-location-input"
                class="input"
                data-testid="add-location"
                value={location()}
                onInput={(e) => setLocation(e.currentTarget.value)}
              />
            </div>
            <div class="field">
              <label for="add-work-type-input">Work Type</label>
              <input
                id="add-work-type-input"
                class="input"
                data-testid="add-work-type"
                value={workType()}
                onInput={(e) => setWorkType(e.currentTarget.value)}
              />
            </div>
            <div class="field">
              <label for="add-posted-date-input">Posted Date</label>
              <input
                id="add-posted-date-input"
                class="input"
                data-testid="add-posted-date"
                placeholder="YYYY-MM-DD"
                value={postedDate()}
                onInput={(e) => setPostedDate(e.currentTarget.value)}
              />
            </div>
          </div>

          <Show when={errorMsg()}>
            {(msg) => (
              <div class="error-banner" data-testid="add-job-error">
                {msg()}
              </div>
            )}
          </Show>

          <div class="modal-foot">
            <span class="group-label">Backend validates & deduplicates canonical URL and SEEK ID.</span>
            <div class="btn-row">
              <button type="button" class="btn" onClick={() => props.onClose()}>
                Cancel
              </button>
              <button type="submit" class="btn btn-primary" data-testid="btn-submit-add-job" disabled={busy()}>
                Add & Score Job
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
