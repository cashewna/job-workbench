import { useState, type FormEvent } from 'react';
import {
  WorkbenchApiClient,
  WorkbenchApiError,
  type JdIntelPayload,
  type JobRecord,
} from '@job-workbench/api-client';

interface AddJobModalProps {
  client: WorkbenchApiClient;
  onClose: () => void;
  onCreated: (job: JobRecord) => void;
}

export function AddJobModal({ client, onClose, onCreated }: AddJobModalProps) {
  const [url, setUrl] = useState('');
  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  const [location, setLocation] = useState('');
  const [workType, setWorkType] = useState('');
  const [postedDate, setPostedDate] = useState('');
  const [intel, setIntel] = useState<JdIntelPayload | undefined>(undefined);
  const [lookupMsg, setLookupMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleLookup() {
    if (!url.trim()) {
      setLookupMsg('Enter a job URL first.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setLookupMsg('Looking up metadata...');
    try {
      const res = await client.lookupJob(url.trim());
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

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    try {
      const created = await client.addJob({
        url: url.trim(),
        company: company.trim(),
        role: role.trim(),
        location: location.trim() || undefined,
        workType: workType.trim() || undefined,
        postedDate: postedDate.trim() || undefined,
        intel,
      });
      onCreated(created);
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
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" data-testid="modal-add-job" role="dialog" aria-modal="true" aria-label="Add Job">
        <div className="modal-head">
          <div>
            <h2>Add Job / SEEK Lookup</h2>
            <p>Paste a SEEK or career URL to pre-fill via backend lookup, then deduplicate and score.</p>
          </div>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div className="field">
            <label htmlFor="add-url-input">Job URL</label>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                id="add-url-input"
                className="input"
                style={{ flex: 1 }}
                data-testid="add-url"
                placeholder="https://www.seek.com.au/job/..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                required
              />
              <button
                type="button"
                className="btn"
                data-testid="btn-lookup-url"
                disabled={busy}
                onClick={handleLookup}
              >
                Lookup
              </button>
            </div>
            {lookupMsg ? (
              <div className="notice-box" data-testid="lookup-status">
                {lookupMsg}
              </div>
            ) : null}
          </div>

          <div className="field-grid">
            <div className="field">
              <label htmlFor="add-company-input">Company</label>
              <input
                id="add-company-input"
                className="input"
                data-testid="add-company"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="add-role-input">Role</label>
              <input
                id="add-role-input"
                className="input"
                data-testid="add-role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="add-location-input">Location</label>
              <input
                id="add-location-input"
                className="input"
                data-testid="add-location"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="add-work-type-input">Work Type</label>
              <input
                id="add-work-type-input"
                className="input"
                data-testid="add-work-type"
                value={workType}
                onChange={(e) => setWorkType(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="add-posted-date-input">Posted Date</label>
              <input
                id="add-posted-date-input"
                className="input"
                data-testid="add-posted-date"
                placeholder="YYYY-MM-DD"
                value={postedDate}
                onChange={(e) => setPostedDate(e.target.value)}
              />
            </div>
          </div>

          {errorMsg ? (
            <div className="error-banner" data-testid="add-job-error">
              {errorMsg}
            </div>
          ) : null}

          <div className="modal-foot">
            <span className="group-label">Backend validates & deduplicates canonical URL and SEEK ID.</span>
            <div className="btn-row">
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" data-testid="btn-submit-add-job" disabled={busy}>
                Add & Score Job
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
