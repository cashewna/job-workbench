import { ChangeDetectionStrategy, Component, effect, input, output, signal } from '@angular/core';
import {
  WorkbenchApiClient,
  WorkbenchApiError,
  type ApplicationRecord,
  type JobRecord,
} from '@job-workbench/api-client';

@Component({
  selector: 'app-apply-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="modal-backdrop" (click)="$event.target === $event.currentTarget && closeModal.emit()">
      <div class="modal" data-testid="modal-apply" role="dialog" aria-modal="true" aria-label="Log Application">
        <div class="modal-head">
          <div>
            <h2>Log Application + Evidence</h2>
            <p>Records application in SQLite and attaches up to 3 MiB PNG/JPG/PDF/WebP/TXT evidence.</p>
          </div>
          <button type="button" class="btn" (click)="closeModal.emit()">Close</button>
        </div>

        <form (submit)="handleSubmit($event)" style="display: flex; flex-direction: column; gap: 12px;">
          <div class="field-grid">
            <div class="field">
              <label for="apply-company-input">Company</label>
              <input
                id="apply-company-input"
                class="input"
                data-testid="apply-company"
                [value]="company()"
                (input)="company.set(val($event))"
                required
              />
            </div>
            <div class="field">
              <label for="apply-role-input">Role</label>
              <input
                id="apply-role-input"
                class="input"
                data-testid="apply-role"
                [value]="role()"
                (input)="role.set(val($event))"
                required
              />
            </div>
            <div class="field">
              <label for="apply-via-input">Via</label>
              <input
                id="apply-via-input"
                class="input"
                data-testid="apply-via"
                [value]="via()"
                (input)="via.set(val($event))"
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
                [value]="appliedDate()"
                (input)="appliedDate.set(val($event))"
                required
              />
            </div>
            <div class="field">
              <label for="apply-status-input">Status</label>
              <input
                id="apply-status-input"
                class="input"
                data-testid="apply-status"
                [value]="status()"
                (input)="status.set(val($event))"
              />
            </div>
          </div>

          <div class="field">
            <label for="apply-notes-input">Notes</label>
            <textarea
              id="apply-notes-input"
              rows="2"
              data-testid="apply-notes"
              [value]="notes()"
              (input)="notes.set(val($event))"
            ></textarea>
          </div>

          <div class="field">
            <label for="apply-evidence-input">Evidence Files (PNG/JPG/PDF/WebP/TXT, &lt; 3 MiB each)</label>
            <input
              id="apply-evidence-input"
              type="file"
              multiple
              data-testid="apply-evidence-files"
              (change)="onFilesSelected($event)"
            />
          </div>

          @if (errorMsg()) {
            <div class="error-banner">{{ errorMsg() }}</div>
          }

          @if (result(); as rec) {
            <div class="notice-box ok" data-testid="apply-result">
              <strong>Logged application #{{ rec.id }} ({{ rec.evidence.length }} evidence file(s))</strong>
              @if (rec.evidence.length > 0) {
                <div class="btn-row">
                  @for (ev of rec.evidence; track ev.id) {
                    <a [href]="client().evidenceUrl(rec.id, ev.filename)" target="_blank" rel="noreferrer">
                      {{ ev.filename }}
                    </a>
                  }
                </div>
              }
            </div>
          }

          <div class="modal-foot">
            <span class="group-label">{{ files().length }} file(s) selected</span>
            <div class="btn-row">
              <button type="button" class="btn" (click)="closeModal.emit()">Close</button>
              <button
                type="button"
                class="btn btn-success"
                data-testid="btn-submit-apply"
                [disabled]="busy()"
                (click)="handleSubmit($event)"
              >
                Submit Application
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `,
})
export class ApplyModalComponent {
  readonly client = input.required<WorkbenchApiClient>();
  readonly job = input<JobRecord | null>(null);
  readonly closeModal = output<void>();
  readonly logged = output<ApplicationRecord>();

  protected readonly company = signal('');
  protected readonly role = signal('');
  protected readonly via = signal('SEEK');
  protected readonly appliedDate = signal(new Date().toISOString().slice(0, 10));
  protected readonly status = signal('Applied');
  protected readonly notes = signal('');
  protected readonly files = signal<File[]>([]);
  protected readonly result = signal<ApplicationRecord | null>(null);
  protected readonly errorMsg = signal('');
  protected readonly busy = signal(false);

  constructor() {
    effect(() => {
      const target = this.job();
      this.company.set(target?.company ?? '');
      this.role.set(target?.role ?? '');
      this.via.set(target?.links[0]?.portal || 'SEEK');
    });
  }

  protected val(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  protected onFilesSelected(event: Event): void {
    const target = event.target as HTMLInputElement;
    this.files.set(Array.from(target.files ?? []));
  }

  protected async handleSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.busy.set(true);
    this.errorMsg.set('');
    try {
      const target = this.job();
      const fd = new FormData();
      if (target?.id) fd.set('jobId', target.id);
      fd.set('company', this.company().trim());
      fd.set('role', this.role().trim());
      fd.set('url', target?.links[0]?.url || '');
      fd.set('via', this.via().trim());
      fd.set('appliedDate', this.appliedDate());
      fd.set('scoreLabel', target ? `${target.rating.toFixed(1)}/10` : '');
      fd.set('status', this.status().trim() || 'Applied');
      fd.set('notes', this.notes().trim());
      for (const file of this.files()) {
        fd.append('evidence', file);
      }
      const created = await this.client().logApplication(fd);
      this.result.set(created);
      this.logged.emit(created);
    } catch (err) {
      if (err instanceof WorkbenchApiError) {
        this.errorMsg.set(`${err.code}: ${err.message}`);
      } else {
        this.errorMsg.set(err instanceof Error ? err.message : 'Failed to log application');
      }
    } finally {
      this.busy.set(false);
    }
  }
}
