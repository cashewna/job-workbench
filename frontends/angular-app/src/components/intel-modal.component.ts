import { ChangeDetectionStrategy, Component, effect, input, output, signal } from '@angular/core';
import {
  WorkbenchApiClient,
  type JobRecord,
} from '@job-workbench/api-client';

@Component({
  selector: 'app-intel-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="modal-backdrop" (click)="$event.target === $event.currentTarget && closeModal.emit()">
      <div class="modal" data-testid="modal-intel" role="dialog" aria-modal="true" aria-label="JD Intelligence">
        <div class="modal-head">
          <div>
            <h2>JD Intelligence & Score Override</h2>
            <p>{{ job().company }} · {{ job().role }} ({{ job().id }})</p>
          </div>
          <button type="button" class="btn" (click)="closeModal.emit()">Close</button>
        </div>

        <form (submit)="handleSubmit($event)" style="display: flex; flex-direction: column; gap: 12px;">
          <div class="field-grid">
            <div class="field">
              <label for="intel-salary-input">Salary Label</label>
              <input
                id="intel-salary-input"
                class="input"
                data-testid="intel-salary"
                [value]="salaryLabel()"
                (input)="salaryLabel.set(val($event))"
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
                [value]="fitScoreOvr()"
                (input)="fitScoreOvr.set(val($event))"
              />
            </div>
          </div>

          <div class="field">
            <label for="intel-summary-input">JD Summary</label>
            <textarea
              id="intel-summary-input"
              rows="4"
              data-testid="intel-summary"
              [value]="jdSummary()"
              (input)="jdSummary.set(val($event))"
            ></textarea>
          </div>

          @if (errorMsg()) {
            <div class="error-banner">{{ errorMsg() }}</div>
          }

          <div class="modal-foot">
            <span class="group-label">Recomputes composite score on backend save.</span>
            <div class="btn-row">
              <button type="button" class="btn" (click)="closeModal.emit()">Cancel</button>
              <button
                type="button"
                class="btn btn-primary"
                data-testid="btn-save-intel"
                [disabled]="busy()"
                (click)="handleSubmit($event)"
              >
                Save Intel
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `,
})
export class IntelModalComponent {
  readonly client = input.required<WorkbenchApiClient>();
  readonly job = input.required<JobRecord>();
  readonly closeModal = output<void>();
  readonly saved = output<JobRecord>();

  protected readonly salaryLabel = signal('');
  protected readonly jdSummary = signal('');
  protected readonly fitScoreOvr = signal('');
  protected readonly errorMsg = signal('');
  protected readonly busy = signal(false);

  constructor() {
    effect(() => {
      const target = this.job();
      this.salaryLabel.set(target.salary || '');
      this.fitScoreOvr.set(String(target.fitScore));
      this.jdSummary.set('');
    });
  }

  protected val(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  protected async handleSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.busy.set(true);
    this.errorMsg.set('');
    try {
      const rawFit = this.fitScoreOvr().trim();
      const parsedFit = rawFit === '' ? null : Number(rawFit);
      const updated = await this.client().upsertIntel(this.job().id, {
        salaryLabel: this.salaryLabel().trim(),
        jdSummary: this.jdSummary().trim(),
        fitScoreOvr: parsedFit !== null && Number.isFinite(parsedFit) ? parsedFit : null,
        source: 'workbench-ui',
      });
      this.saved.emit(updated);
    } catch (err) {
      this.errorMsg.set(err instanceof Error ? err.message : 'Failed to save intel');
    } finally {
      this.busy.set(false);
    }
  }
}
