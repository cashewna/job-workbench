import { ChangeDetectionStrategy, Component, type OnInit, input, output, signal } from '@angular/core';
import {
  WorkbenchApiClient,
  type ProfileResponse,
  type ProfileSettingsUpdateRequest,
} from '@job-workbench/api-client';

@Component({
  selector: 'app-settings-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="modal-backdrop" (click)="$event.target === $event.currentTarget && closeModal.emit()">
      <div class="modal" data-testid="modal-settings" role="dialog" aria-modal="true" aria-label="Profile Settings">
        <div class="modal-head">
          <div>
            <h2>Profile &amp; Rubric Settings</h2>
            <p>
              Active profile: <strong>{{ profile()?.profileId ?? 'example' }}</strong> · Override labels &amp; export headers in SQLite.
            </p>
          </div>
          <button type="button" class="btn" (click)="closeModal.emit()">Close</button>
        </div>

        <form (submit)="handleSubmit($event)">
          <div class="form-grid">
            <label class="field">
              <span>Candidate Name</span>
              <input
                type="text"
                class="input"
                data-testid="settings-candidate-name"
                [value]="candidateName()"
                (input)="candidateName.set(val($event))"
              />
            </label>
            <label class="field">
              <span>Candidate Contact / City</span>
              <input
                type="text"
                class="input"
                data-testid="settings-candidate-contact"
                [value]="candidateContact()"
                (input)="candidateContact.set(val($event))"
              />
            </label>
            <label class="field">
              <span>Local Zone Filter Label</span>
              <input
                type="text"
                class="input"
                data-testid="settings-home-label"
                [value]="homeLabel()"
                (input)="homeLabel.set(val($event))"
              />
            </label>
            <label class="field">
              <span>Transit Corridor Filter Label</span>
              <input
                type="text"
                class="input"
                data-testid="settings-metro-label"
                [value]="metroLabel()"
                (input)="metroLabel.set(val($event))"
              />
            </label>
            <label class="field" style="grid-column: 1 / -1;">
              <span>Effort Report Heading</span>
              <input
                type="text"
                class="input"
                data-testid="settings-report-heading"
                [value]="reportHeading()"
                (input)="reportHeading.set(val($event))"
              />
            </label>
            <label class="field" style="grid-column: 1 / -1;">
              <span>Effort Report Footer Label</span>
              <input
                type="text"
                class="input"
                data-testid="settings-report-footer"
                [value]="reportFooter()"
                (input)="reportFooter.set(val($event))"
              />
            </label>
          </div>

          @if (errorMsg()) {
            <div class="error-banner">{{ errorMsg() }}</div>
          }

          <div class="modal-foot">
            <button type="button" class="btn" (click)="closeModal.emit()">Cancel</button>
            <button
              type="button"
              class="btn btn-primary"
              data-testid="btn-save-settings"
              [disabled]="busy()"
              (click)="handleSubmit($event)"
            >
              {{ busy() ? 'Saving...' : 'Save Settings' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  `,
})
export class SettingsModalComponent implements OnInit {
  readonly client = input.required<WorkbenchApiClient>();
  readonly profile = input<ProfileResponse | null>(null);
  readonly closeModal = output<void>();
  readonly saved = output<ProfileResponse>();

  protected readonly candidateName = signal('');
  protected readonly candidateContact = signal('');
  protected readonly homeLabel = signal('Local Zone');
  protected readonly metroLabel = signal('Direct Transit');
  protected readonly reportHeading = signal('');
  protected readonly reportFooter = signal('');
  protected readonly busy = signal(false);
  protected readonly errorMsg = signal('');

  ngOnInit(): void {
    const p = this.profile();
    this.candidateName.set(p?.overrides.candidateName ?? p?.candidate.fullName ?? '');
    this.candidateContact.set(p?.overrides.candidateContact ?? p?.candidate.location ?? '');
    this.homeLabel.set(p?.overrides.homeLabel ?? p?.locationLabels.homeLabel ?? 'Local Zone');
    this.metroLabel.set(p?.overrides.metroLabel ?? p?.locationLabels.metroLabel ?? 'Direct Transit');
    this.reportHeading.set(p?.overrides.reportHeading ?? p?.reportPreset.heading ?? '');
    this.reportFooter.set(p?.overrides.reportFooter ?? p?.reportPreset.footerLabel ?? '');
  }

  protected val(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected async handleSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.busy.set(true);
    this.errorMsg.set('');
    try {
      const payload: ProfileSettingsUpdateRequest = {
        candidateName: this.candidateName().trim() || null,
        candidateContact: this.candidateContact().trim() || null,
        homeLabel: this.homeLabel().trim() || null,
        metroLabel: this.metroLabel().trim() || null,
        reportHeading: this.reportHeading().trim() || null,
        reportFooter: this.reportFooter().trim() || null,
      };
      const updated = await this.client().updateProfileSettings(payload);
      this.saved.emit(updated);
    } catch (err) {
      this.errorMsg.set(err instanceof Error ? err.message : 'Failed saving profile settings');
    } finally {
      this.busy.set(false);
    }
  }
}
