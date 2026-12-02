import { For, Show, createSignal } from 'solid-js';
import {
  WorkbenchApiClient,
  type EffortPdfResponse,
  type EffortReportResponse,
} from '@job-workbench/api-client';
import { useDialogFocus } from '../utils/dialogFocus.ts';

interface EffortModalProps {
  client: WorkbenchApiClient;
  heading?: string;
  onClose: () => void;
}

export function EffortModal(props: EffortModalProps) {
  const [from, setFrom] = createSignal('');
  const [to, setTo] = createSignal('');
  const [report, setReport] = createSignal<EffortReportResponse | null>(null);
  const [pdfMeta, setPdfMeta] = createSignal<EffortPdfResponse | null>(null);
  const [listOnly, setListOnly] = createSignal(false);
  const [errorMsg, setErrorMsg] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  let dialogRef: HTMLDivElement | undefined;
  useDialogFocus(() => dialogRef);

  async function loadReport(qFrom = from(), qTo = to()) {
    setBusy(true);
    setErrorMsg('');
    try {
      const data = await props.client.getEffort(qFrom || undefined, qTo || undefined);
      setReport(data);
      if (!qFrom) setFrom(data.from);
      if (!qTo) setTo(data.to);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load effort report');
    } finally {
      setBusy(false);
    }
  }

  void loadReport('', '');

  async function handleCompilePdf() {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await props.client.compileEffortPdf({
        from: from() || undefined,
        to: to() || undefined,
        listOnly: listOnly(),
      });
      setPdfMeta(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to compile effort PDF');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div ref={dialogRef} class="modal" data-testid="modal-effort" role="dialog" aria-modal="true" aria-label={props.heading || 'Job Search Effort Report'}>
        <div class="modal-head">
          <div>
            <h2>{props.heading || 'Job Search Effort Report'} &amp; PDF</h2>
            <p>Review applications within the reporting window and compile a Typst evidence pack (&lt; 3 MiB).</p>
          </div>
          <button type="button" class="btn" onClick={() => props.onClose()}>
            Close
          </button>
        </div>

        <div class="filter-row">
          <div class="btn-row">
            <label class="field">
              <span>From</span>
              <input
                type="date"
                class="input"
                style={{ 'min-width': '140px' }}
                data-testid="effort-from"
                value={from()}
                onInput={(e) => setFrom(e.currentTarget.value)}
              />
            </label>
            <label class="field">
              <span>To</span>
              <input
                type="date"
                class="input"
                style={{ 'min-width': '140px' }}
                data-testid="effort-to"
                value={to()}
                onInput={(e) => setTo(e.currentTarget.value)}
              />
            </label>
          </div>

          <div class="btn-row">
            <label style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px', 'font-size': '12px' }}>
              <input
                type="checkbox"
                checked={listOnly()}
                onChange={(e) => setListOnly(e.currentTarget.checked)}
              />
              List only
            </label>
            <button
              type="button"
              class="btn"
              data-testid="btn-refresh-effort"
              disabled={busy()}
              onClick={() => void loadReport(from(), to())}
            >
              Refresh Report
            </button>
            <button
              type="button"
              class="btn btn-primary"
              data-testid="btn-compile-pdf"
              disabled={busy()}
              onClick={() => void handleCompilePdf()}
            >
              Compile Typst PDF
            </button>
          </div>
        </div>

        <Show when={errorMsg()}>
          {(msg) => <div class="error-banner">{msg()}</div>}
        </Show>

        <Show when={report()}>
          {(rep) => (
            <div class="notice-box" data-testid="effort-total">
              Total in window: <strong>{rep().total}</strong> · With evidence:{' '}
              <strong>{rep().withEvidence}</strong> · Missing evidence:{' '}
              <strong>{rep().missingEvidence}</strong> ({rep().from} to {rep().to})
            </div>
          )}
        </Show>

        <Show when={pdfMeta()}>
          {(meta) => (
            <div class="notice-box ok">
              <div class="btn-row" style={{ 'justify-content': 'space-between' }}>
                <span data-testid="effort-pdf-meta" class="effort-meta-badges">
                  <span>
                    Compiled <strong>{meta().filename}</strong> ({(meta().sizeBytes / 1024).toFixed(1)} KiB)
                  </span>
                  <span class={`tag ${meta().underLimit ? 'tag-fresh' : 'tag-warn'}`}>
                    {meta().underLimit ? 'Under 3 MiB' : 'Over 3 MiB'}
                  </span>
                  <Show when={meta().listOnly}>
                    <span class="tag tag-tracker">List only</span>
                  </Show>
                  <Show when={meta().fallbackApplied}>
                    <span class="tag tag-warn">Fallback layout</span>
                  </Show>
                  <span class="sr-only">underLimit: {String(meta().underLimit)}</span>
                </span>
                <a
                  class="btn btn-primary"
                  data-testid="effort-pdf-link"
                  href={props.client.effortPdfUrl(meta().filename)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Download Effort PDF
                </a>
              </div>
            </div>
          )}
        </Show>

        <div style={{ 'overflow-x': 'auto' }}>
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
              <For each={report()?.rows ?? []}>
                {(row) => (
                  <tr data-testid="effort-row">
                    <td>{row.num}</td>
                    <td>{row.date}</td>
                    <td>{row.company}</td>
                    <td>{row.role}</td>
                    <td>{row.via}</td>
                    <td>{row.status}</td>
                    <td>
                      <Show
                        when={row.evidenceLinks.length > 0}
                        fallback={<span class="group-label">{row.evidence.state}</span>}
                      >
                        <div class="btn-row">
                          <For each={row.evidenceLinks}>
                            {(ev) => (
                              <a
                                data-testid="effort-evidence-link"
                                href={props.client.url(ev.href)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {ev.file}
                              </a>
                            )}
                          </For>
                        </div>
                      </Show>
                    </td>
                  </tr>
                )}
              </For>
              <Show when={report() && report()!.rows.length === 0}>
                <tr>
                  <td colspan={7} class="empty-state">
                    No applications in this date window.
                  </td>
                </tr>
              </Show>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
