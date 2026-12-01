import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import {
  WorkbenchApiClient,
  WorkbenchApiError,
  type JdIntelPayload,
  type JobRecord,
} from '@job-workbench/api-client';

@Component({
  selector: 'app-add-job-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="modal-backdrop" (click)="$event.target === $event.currentTarget && closeModal.emit()">
      <div class="modal" data-testid="modal-add-job" role="dialog" aria-modal="true" aria-label="Add Job">
        <div class="modal-head">
          <div>
            <h2>Add Job / SEEK Lookup</h2>
            <p>Paste a SEEK or career URL to pre-fill via backend lookup, then deduplicate and score.</p>
          </div>
          <button type="button" class="btn" (click)="closeModal.emit()">Close</button>
        </div>

        <form (submit)="handleSubmit($event)" style="display: flex; flex-direction: column; gap: 12px;">
          <div class="field">
            <label for="add-url-input">Job URL</label>
            <div style="display: flex; gap: 8px;">
              <input
                id="add-url-input"
                class="input"
                style="flex: 1;"
                data-testid="add-url"
                placeholder="https://www.seek.com.au/job/..."
                [value]="url()"
                (input)="url.set(val($event))"
                required
              />
              <button
                type="button"
                class="btn"
                data-testid="btn-lookup-url"
                [disabled]="busy()"
                (click)="handleLookup()"
              >
                Lookup
              </button>
            </div>
            @if (lookupMsg()) {
              <div class="notice-box" data-testid="lookup-status">{{ lookupMsg() }}</div>
            }
          </div>

          <div class="field-grid">
            <div class="field">
              <label for="add-company-input">Company</label>
              <input
                id="add-company-input"
                class="input"
                data-testid="add-company"
                [value]="company()"
                (input)="company.set(val($event))"
                required
              />
            </div>
            <div class="field">
              <label for="add-role-input">Role</label>
              <input
                id="add-role-input"
                class="input"
                data-testid="add-role"
                [value]="role()"
                (input)="role.set(val($event))"
                required
              />
            </div>
            <div class="field">
              <label for="add-location-input">Location</label>
              <input
                id="add-location-input"
                class="input"
                data-testid="add-location"
                [value]="location()"
                (input)="location.set(val($event))"
              />
            </div>
            <div class="field">
              <label for="add-work-type-input">Work Type</label>
              <input
                id="add-work-type-input"
                class="input"
                data-testid="add-work-type"
                [value]="workType()"
                (input)="workType.set(val($event))"
              />
            </div>
            <div class="field">
              <label for="add-posted-date-input">Posted Date</label>
              <input
                id="add-posted-date-input"
                class="input"
                data-testid="add-posted-date"
                placeholder="YYYY-MM-DD"
                [value]="postedDate()"
                (input)="postedDate.set(val($event))"
              />
            </div>
          </div>

          @if (errorMsg()) {
            <div class="error-banner" data-testid="add-job-error">{{ errorMsg() }}</div>
          }

          <div class="modal-foot">
            <span class="group-label">Backend validates & deduplicates canonical URL and SEEK ID.</span>
            <div class="btn-row">
              <button type="button" class="btn" (click)="closeModal.emit()">Cancel</button>
              <button
                type="button"
                class="btn btn-primary"
                data-testid="btn-submit-add-job"
                [disabled]="busy()"
                (click)="handleSubmit($event)"
              >
                Add & Score Job
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `,
})
export class AddJobModalComponent {
  readonly client = input.required<WorkbenchApiClient>();
  readonly closeModal = output<void>();
  readonly created = output<JobRecord>();

  protected readonly url = signal('');
  protected readonly company = signal('');
  protected readonly role = signal('');
  protected readonly location = signal('');
  protected readonly workType = signal('');
  protected readonly postedDate = signal('');
  protected readonly intel = signal<JdIntelPayload | undefined>(undefined);
  protected readonly lookupMsg = signal('');
  protected readonly errorMsg = signal('');
  protected readonly busy = signal(false);

  protected val(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected async handleLookup(): Promise<void> {
    if (!this.url().trim()) {
      this.lookupMsg.set('Enter a job URL first.');
      return;
    }
    this.busy.set(true);
    this.errorMsg.set('');
    this.lookupMsg.set('Looking up metadata...');
    try {
      const res = await this.client().lookupJob(this.url().trim());
      if (res.canonicalUrl) this.url.set(res.canonicalUrl);
      if (res.company) this.company.set(res.company);
      if (res.role) this.role.set(res.role);
      if (res.location) this.location.set(res.location);
      if (res.workType) this.workType.set(res.workType);
      if (res.postedDate) this.postedDate.set(res.postedDate);
      if (res.fetched) {
        this.intel.set({
          salaryLabel: res.salaryLabel || '',
          teaser: res.teaser || '',
          bulletPoints: res.bulletPoints ?? [],
          classification: res.classification || '',
          subclassification: res.subclassification || '',
          workArrangement: res.workArrangement || '',
          locationLabel: res.location || '',
          source: res.source || 'lookup',
        });
        this.lookupMsg.set(`Fetched (${res.source || res.portal}) · ${res.company || ''} - ${res.role || ''}`);
      } else {
        this.lookupMsg.set(`Lookup fallback (${res.reason || 'no metadata'}): fill fields manually.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lookup failed';
      this.lookupMsg.set(`Lookup error: ${msg}`);
    } finally {
      this.busy.set(false);
    }
  }

  protected async handleSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.busy.set(true);
    this.errorMsg.set('');
    try {
      const job = await this.client().addJob({
        url: this.url().trim(),
        company: this.company().trim(),
        role: this.role().trim(),
        location: this.location().trim() || undefined,
        workType: this.workType().trim() || undefined,
        postedDate: this.postedDate().trim() || undefined,
        intel: this.intel(),
      });
      this.created.emit(job);
    } catch (err) {
      if (err instanceof WorkbenchApiError) {
        const suffix = err.existingJobId ? ` (existing: ${err.existingJobId})` : '';
        this.errorMsg.set(`${err.code}: ${err.message}${suffix}`);
      } else {
        this.errorMsg.set(err instanceof Error ? err.message : 'Failed to add job');
      }
    } finally {
      this.busy.set(false);
    }
  }
}
