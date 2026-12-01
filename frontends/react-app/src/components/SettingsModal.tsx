import { useState, type FormEvent } from 'react';
import {
  WorkbenchApiClient,
  type ProfileResponse,
  type ProfileSettingsUpdateRequest,
} from '@job-workbench/api-client';

interface SettingsModalProps {
  client: WorkbenchApiClient;
  profile: ProfileResponse | null;
  onClose: () => void;
  onSaved: (updated: ProfileResponse) => void;
}

export function SettingsModal({ client, profile, onClose, onSaved }: SettingsModalProps) {
  const [candidateName, setCandidateName] = useState(
    profile?.overrides.candidateName ?? profile?.candidate.fullName ?? '',
  );
  const [candidateContact, setCandidateContact] = useState(
    profile?.overrides.candidateContact ?? profile?.candidate.location ?? '',
  );
  const [homeLabel, setHomeLabel] = useState(
    profile?.overrides.homeLabel ?? profile?.locationLabels.homeLabel ?? 'Local Zone',
  );
  const [metroLabel, setMetroLabel] = useState(
    profile?.overrides.metroLabel ?? profile?.locationLabels.metroLabel ?? 'Direct Transit',
  );
  const [reportHeading, setReportHeading] = useState(
    profile?.overrides.reportHeading ?? profile?.reportPreset.heading ?? '',
  );
  const [reportFooter, setReportFooter] = useState(
    profile?.overrides.reportFooter ?? profile?.reportPreset.footerLabel ?? '',
  );
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    try {
      const payload: ProfileSettingsUpdateRequest = {
        candidateName: candidateName.trim() || null,
        candidateContact: candidateContact.trim() || null,
        homeLabel: homeLabel.trim() || null,
        metroLabel: metroLabel.trim() || null,
        reportHeading: reportHeading.trim() || null,
        reportFooter: reportFooter.trim() || null,
      };
      const updated = await client.updateProfileSettings(payload);
      onSaved(updated);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed saving profile settings');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" data-testid="modal-settings" role="dialog" aria-modal="true" aria-label="Profile Settings">
        <div className="modal-head">
          <div>
            <h2>Profile &amp; Rubric Settings</h2>
            <p>
              Active profile: <strong>{profile?.profileId ?? 'example'}</strong> · Override labels &amp; export headers in SQLite.
            </p>
          </div>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div className="form-grid">
            <label className="field">
              <span>Candidate Name</span>
              <input
                type="text"
                className="input"
                data-testid="settings-candidate-name"
                value={candidateName}
                onChange={(e) => setCandidateName(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Candidate Contact / City</span>
              <input
                type="text"
                className="input"
                data-testid="settings-candidate-contact"
                value={candidateContact}
                onChange={(e) => setCandidateContact(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Local Zone Filter Label</span>
              <input
                type="text"
                className="input"
                data-testid="settings-home-label"
                value={homeLabel}
                onChange={(e) => setHomeLabel(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Transit Corridor Filter Label</span>
              <input
                type="text"
                className="input"
                data-testid="settings-metro-label"
                value={metroLabel}
                onChange={(e) => setMetroLabel(e.target.value)}
              />
            </label>
            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span>Effort Report Heading</span>
              <input
                type="text"
                className="input"
                data-testid="settings-report-heading"
                value={reportHeading}
                onChange={(e) => setReportHeading(e.target.value)}
              />
            </label>
            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span>Effort Report Footer Label</span>
              <input
                type="text"
                className="input"
                data-testid="settings-report-footer"
                value={reportFooter}
                onChange={(e) => setReportFooter(e.target.value)}
              />
            </label>
          </div>

          {errorMsg ? <div className="error-banner">{errorMsg}</div> : null}

          <div className="modal-foot">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" data-testid="btn-save-settings" disabled={busy}>
              {busy ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
