import { ChangeDetectionStrategy, Component, effect, input, output, signal } from '@angular/core';
import type { JobRecord, ProfileResponse } from '@job-workbench/api-client';
import {
  TEMPLATE_KEYS,
  buildQuickPitch,
  buildQuickSwapCoverLetter,
  templateForJob,
  type QuickSwapTemplateKey,
} from '@job-workbench/quick-apply';

@Component({
  selector: 'app-quick-swap-drawer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="drawer-backdrop" (click)="$event.target === $event.currentTarget && closeDrawer.emit()">
      <aside class="drawer" data-testid="drawer-quick-swap" aria-label="Quick-Swap Cover Letter">
        <div class="modal-head">
          <div>
            <h2>Quick-Swap Kit</h2>
            <p>{{ job().company }} · {{ job().role }} ({{ job().resumeTrack }})</p>
          </div>
          <button type="button" class="btn" (click)="closeDrawer.emit()">Close</button>
        </div>

        <div class="field">
          <label for="qs-template-select">Template</label>
          <select
            id="qs-template-select"
            class="select"
            data-testid="qs-template-select"
            [value]="templateKey()"
            (change)="handleTemplateChange(val($event))"
          >
            @for (key of templateKeys; track key) {
              <option [value]="key">{{ key }}</option>
            }
          </select>
        </div>

        <div class="field">
          <label for="qs-pitch-text">Quick Screening Pitch</label>
          <textarea
            id="qs-pitch-text"
            rows="4"
            data-testid="qs-pitch"
            [value]="pitch()"
            (input)="pitch.set(val($event))"
          ></textarea>
        </div>

        <div class="field" style="flex: 1;">
          <label for="qs-cl-text">Cover Letter</label>
          <textarea
            id="qs-cl-text"
            rows="16"
            data-testid="qs-cover-letter"
            [value]="coverLetter()"
            (input)="coverLetter.set(val($event))"
          ></textarea>
        </div>

        <div class="modal-foot">
          <span class="group-label">Track PDF: {{ job().resumeTrack }}</span>
          <div class="btn-row">
            <button type="button" class="btn btn-primary" data-testid="btn-copy-cl" (click)="copyCoverLetter()">
              Copy Cover Letter
            </button>
          </div>
        </div>
      </aside>
    </div>
  `,
})
export class QuickSwapDrawerComponent {
  readonly job = input.required<JobRecord>();
  readonly profile = input<ProfileResponse | null>(null);
  readonly closeDrawer = output<void>();
  readonly notify = output<string>();

  protected readonly templateKeys = TEMPLATE_KEYS;
  protected readonly templateKey = signal<QuickSwapTemplateKey>('Tech');
  protected readonly coverLetter = signal('');
  protected readonly pitch = signal('');

  constructor() {
    effect(() => {
      const target = this.job();
      const prof = this.profile();
      const nextTpl = templateForJob(target);
      this.templateKey.set(nextTpl);
      this.coverLetter.set(buildQuickSwapCoverLetter(nextTpl, target.company, target.role, target.location, undefined, prof));
      this.pitch.set(buildQuickPitch(nextTpl, target.company, target.role, target.location, prof));
    });
  }

  protected val(event: Event): string {
    return (event.target as HTMLSelectElement | HTMLTextAreaElement).value;
  }

  protected handleTemplateChange(raw: string): void {
    const nextTpl = raw as QuickSwapTemplateKey;
    const target = this.job();
    const prof = this.profile();
    this.templateKey.set(nextTpl);
    this.coverLetter.set(buildQuickSwapCoverLetter(nextTpl, target.company, target.role, target.location, undefined, prof));
    this.pitch.set(buildQuickPitch(nextTpl, target.company, target.role, target.location, prof));
  }

  protected async copyCoverLetter(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.coverLetter());
      this.notify.emit('Copied Quick-Swap cover letter.');
    } catch {
      this.notify.emit('Clipboard unavailable; select and copy from the box.');
    }
  }
}
