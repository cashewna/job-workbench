import { Show, createSignal } from 'solid-js';
import {
  WorkbenchApiClient,
  type ProfileResponse,
  type ProfileSettingsUpdateRequest,
} from '@job-workbench/api-client';
import { useDialogFocus } from '../utils/dialogFocus.ts';

interface SettingsModalProps {
  client: WorkbenchApiClient;
  profile: ProfileResponse | null;
  onClose: () => void;
  onSaved: (updated: ProfileResponse) => void;
}

export function SettingsModal(props: SettingsModalProps) {
  const [candidateName, setCandidateName] = createSignal(
    props.profile?.overrides.candidateName ?? props.profile?.candidate.fullName ?? '',
  );
  const [candidateContact, setCandidateContact] = createSignal(
    props.profile?.overrides.candidateContact ?? props.profile?.candidate.location ?? '',
  );
  const [homeLabel, setHomeLabel] = createSignal(
    props.profile?.overrides.homeLabel ?? props.profile?.locationLabels.homeLabel ?? 'Local Zone',
  );
  const [metroLabel, setMetroLabel] = createSignal(
    props.profile?.overrides.metroLabel ?? props.profile?.locationLabels.metroLabel ?? 'Direct Transit',
  );
  const [reportHeading, setReportHeading] = createSignal(
    props.profile?.overrides.reportHeading ?? props.profile?.reportPreset.heading ?? '',
  );
  const [reportFooter, setReportFooter] = createSignal(
    props.profile?.overrides.reportFooter ?? props.profile?.reportPreset.footerLabel ?? '',
  );
  const [busy, setBusy] = createSignal(false);
  const [errorMsg, setErrorMsg] = createSignal('');
  let dialogRef: HTMLDivElement | undefined;
  useDialogFocus(() => dialogRef);

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    try {
      const payload: ProfileSettingsUpdateRequest = {
        candidateName: candidateName().trim() || null,
        candidateContact: candidateContact().trim() || null,
        homeLabel: homeLabel().trim() || null,
        metroLabel: metroLabel().trim() || null,
        reportHeading: reportHeading().trim() || null,
        reportFooter: reportFooter().trim() || null,
      };
      const updated = await props.client.updateProfileSettings(payload);
      props.onSaved(updated);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed saving profile settings');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div ref={dialogRef} class="modal" data-testid="modal-settings" role="dialog" aria-modal="true" aria-label="Profile Settings">
        <div class="modal-head">
          <div>
            <h2>Profile &amp; Rubric Settings</h2>
            <p>
              Active profile: <strong>{props.profile?.profileId ?? 'example'}</strong> · Override labels &amp; export headers in SQLite.
            </p>
          </div>
          <button type="button" class="btn" onClick={() => props.onClose()}>
            Close
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div class="form-grid">
            <label class="field">
              <span>Candidate Name</span>
              <input
                type="text"
                class="input"
                data-testid="settings-candidate-name"
                value={candidateName()}
                onInput={(e) => setCandidateName(e.currentTarget.value)}
              />
            </label>
            <label class="field">
              <span>Candidate Contact / City</span>
              <input
                type="text"
                class="input"
                data-testid="settings-candidate-contact"
                value={candidateContact()}
                onInput={(e) => setCandidateContact(e.currentTarget.value)}
              />
            </label>
            <label class="field">
              <span>Local Zone Filter Label</span>
              <input
                type="text"
                class="input"
                data-testid="settings-home-label"
                value={homeLabel()}
                onInput={(e) => setHomeLabel(e.currentTarget.value)}
              />
            </label>
            <label class="field">
              <span>Transit Corridor Filter Label</span>
              <input
                type="text"
                class="input"
                data-testid="settings-metro-label"
                value={metroLabel()}
                onInput={(e) => setMetroLabel(e.currentTarget.value)}
              />
            </label>
            <label class="field" style={{ 'grid-column': '1 / -1' }}>
              <span>Effort Report Heading</span>
              <input
                type="text"
                class="input"
                data-testid="settings-report-heading"
                value={reportHeading()}
                onInput={(e) => setReportHeading(e.currentTarget.value)}
              />
            </label>
            <label class="field" style={{ 'grid-column': '1 / -1' }}>
              <span>Effort Report Footer Label</span>
              <input
                type="text"
                class="input"
                data-testid="settings-report-footer"
                value={reportFooter()}
                onInput={(e) => setReportFooter(e.currentTarget.value)}
              />
            </label>
          </div>

          <Show when={errorMsg()}>
            {(msg) => <div class="error-banner">{msg()}</div>}
          </Show>

          <div class="modal-foot">
            <button type="button" class="btn" onClick={() => props.onClose()}>
              Cancel
            </button>
            <button type="submit" class="btn btn-primary" data-testid="btn-save-settings" disabled={busy()}>
              {busy() ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
