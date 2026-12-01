import { ChangeDetectionStrategy, Component, type OnInit, input, output, signal } from '@angular/core';
import {
  WorkbenchApiClient,
  type EffortPdfResponse,
  type EffortReportResponse,
} from '@job-workbench/api-client';

@Component({
  selector: 'app-effort-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="modal-backdrop" (click)="$event.target === $event.currentTarget && closeModal.emit()">
      <div class="modal" data-testid="modal-effort" role="dialog" aria-modal="true" [attr.aria-label]="heading() || 'Job Search Effort Report'">
        <div class="modal-head">
          <div>
            <h2>{{ heading() || 'Job Search Effort Report' }} &amp; PDF</h2>
            <p>Review applications within the reporting window and compile a Typst evidence pack (&lt; 3 MiB).</p>
          </div>
          <button type="button" class="btn" (click)="closeModal.emit()">Close</button>
        </div>

        <div class="filter-row">
          <div class="btn-row">
            <label class="field">
              <span>From</span>
              <input
                type="date"
                class="input"
                style="min-width: 140px;"
                data-testid="effort-from"
                [value]="from()"
                (input)="from.set(val($event))"
              />
            </label>
            <label class="field">
              <span>To</span>
              <input
                type="date"
                class="input"
                style="min-width: 140px;"
                data-testid="effort-to"
                [value]="to()"
                (input)="to.set(val($event))"
              />
            </label>
          </div>

          <div class="btn-row">
            <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 12px;">
              <input
                type="checkbox"
                [checked]="listOnly()"
                (change)="listOnly.set(checked($event))"
              />
              List only
            </label>
            <button
              type="button"
              class="btn"
              data-testid="btn-refresh-effort"
              [disabled]="busy()"
              (click)="loadReport(from(), to())"
            >
              Refresh Report
            </button>
            <button
              type="button"
              class="btn btn-primary"
              data-testid="btn-compile-pdf"
              [disabled]="busy()"
              (click)="handleCompilePdf()"
            >
              Compile Typst PDF
            </button>
          </div>
        </div>

        @if (errorMsg()) {
          <div class="error-banner">{{ errorMsg() }}</div>
        }

        @if (report(); as rep) {
          <div class="notice-box" data-testid="effort-total">
            Total in window: <strong>{{ rep.total }}</strong> · With evidence:
            <strong>{{ rep.withEvidence }}</strong> · Missing evidence:
            <strong>{{ rep.missingEvidence }}</strong> ({{ rep.from }} to {{ rep.to }})
          </div>
        }

        @if (pdfMeta(); as meta) {
          <div class="notice-box ok">
            <div class="btn-row" style="justify-content: space-between;">
              <span data-testid="effort-pdf-meta">
                Compiled {{ meta.filename }} ({{ (meta.sizeBytes / 1024).toFixed(1) }} KiB · underLimit:
                {{ meta.underLimit }} · listOnly: {{ meta.listOnly }} · fallbackApplied:
                {{ meta.fallbackApplied }})
              </span>
              <a
                class="btn btn-primary"
                data-testid="effort-pdf-link"
                [href]="client().effortPdfUrl(meta.filename)"
                target="_blank"
                rel="noreferrer"
              >
                Download Effort PDF
              </a>
            </div>
          </div>
        }

        <div style="overflow-x: auto;">
          <table class="effort-table" data-testid="effort-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Date</th>
                <th>Company</th>
                <th>Role</th>
                <th>Via</th>
                <th>Status</th>
                <th>Evidence</th>
              </tr>
            </thead>
            <tbody>
              @for (row of report()?.rows ?? []; track row.num + '-' + row.date + '-' + row.company) {
                <tr data-testid="effort-row">
                  <td>{{ row.num }}</td>
                  <td>{{ row.date }}</td>
                  <td>{{ row.company }}</td>
                  <td>{{ row.role }}</td>
                  <td>{{ row.via }}</td>
                  <td>{{ row.status }}</td>
                  <td>
                    @if (row.evidenceLinks.length > 0) {
                      <div class="btn-row">
                        @for (ev of row.evidenceLinks; track ev.href) {
                          <a
                            data-testid="effort-evidence-link"
                            [href]="client().url(ev.href)"
                            target="_blank"
                            rel="noreferrer"
                          >
                            {{ ev.file }}
                          </a>
                        }
                      </div>
                    } @else {
                      <span class="group-label">{{ row.evidence.state }}</span>
                    }
                  </td>
                </tr>
              }
              @if (report() && report()!.rows.length === 0) {
                <tr>
                  <td colspan="7" class="empty-state">No applications in this date window.</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `,
})
export class EffortModalComponent implements OnInit {
  readonly client = input.required<WorkbenchApiClient>();
  readonly heading = input<string>();
  readonly closeModal = output<void>();

  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly report = signal<EffortReportResponse | null>(null);
  protected readonly pdfMeta = signal<EffortPdfResponse | null>(null);
  protected readonly listOnly = signal(false);
  protected readonly errorMsg = signal('');
  protected readonly busy = signal(false);

  ngOnInit(): void {
    void this.loadReport('', '');
  }

  protected val(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected async loadReport(qFrom = this.from(), qTo = this.to()): Promise<void> {
    this.busy.set(true);
    this.errorMsg.set('');
    try {
      const data = await this.client().getEffort(qFrom || undefined, qTo || undefined);
      this.report.set(data);
      if (!qFrom) this.from.set(data.from);
      if (!qTo) this.to.set(data.to);
    } catch (err) {
      this.errorMsg.set(err instanceof Error ? err.message : 'Failed to load effort report');
    } finally {
      this.busy.set(false);
    }
  }

  protected async handleCompilePdf(): Promise<void> {
    this.busy.set(true);
    this.errorMsg.set('');
    try {
      const res = await this.client().compileEffortPdf({
        from: this.from() || undefined,
        to: this.to() || undefined,
        listOnly: this.listOnly(),
      });
      this.pdfMeta.set(res);
    } catch (err) {
      this.errorMsg.set(err instanceof Error ? err.message : 'Failed to compile effort PDF');
    } finally {
      this.busy.set(false);
    }
  }
}
