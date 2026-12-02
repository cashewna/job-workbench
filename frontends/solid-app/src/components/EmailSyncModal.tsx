import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import {
  WorkbenchApiClient,
  WorkbenchApiError,
  type EmailSyncApplyResponse,
  type EmailSyncPreviewResponse,
} from '@job-workbench/api-client';
import { useDialogFocus } from '../utils/dialogFocus.ts';

interface EmailSyncModalProps {
  source: 'gmail' | 'stalwart';
  client: WorkbenchApiClient;
  onClose: () => void;
  onApplied: (res: EmailSyncApplyResponse) => void;
}

export function EmailSyncModal(props: EmailSyncModalProps) {
  const [since, setSince] = createSignal('2025-01-01');
  const [loading, setLoading] = createSignal(true);
  const [applying, setApplying] = createSignal(false);
  const [error, setError] = createSignal('');
  const [preview, setPreview] = createSignal<EmailSyncPreviewResponse | null>(null);
  const [selectedUpdateIds, setSelectedUpdateIds] = createSignal<number[]>([]);
  const [selectedInsertIndices, setSelectedInsertIndices] = createSignal<number[]>([]);
  let dialogRef: HTMLDivElement | undefined;
  useDialogFocus(() => dialogRef, { onEscape: () => props.onClose() });

  let reqSeq = 0;

  const sourceLabel = createMemo(() => (props.source === 'gmail' ? 'Gmail' : 'Stalwart'));

  async function runPreview(src: 'gmail' | 'stalwart', sinceDate: string) {
    const seq = ++reqSeq;
    setLoading(true);
    setError('');
    try {
      const res = await props.client.previewEmailSync({
        source: src,
        since: sinceDate.trim() || undefined,
      });
      if (seq !== reqSeq) return;
      setPreview(res);
      setSelectedUpdateIds(res.updates.map((u) => u.existingId));
      setSelectedInsertIndices(res.inserts.map((_, idx) => idx));
    } catch (err) {
      if (seq !== reqSeq) return;
      setPreview(null);
      setSelectedUpdateIds([]);
      setSelectedInsertIndices([]);
      if (err instanceof WorkbenchApiError) {
        setError(err.message || `${err.code}`);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to preview email sync');
      }
    } finally {
      if (seq === reqSeq) setLoading(false);
    }
  }

  createEffect(
    () => props.source,
    (src) => {
      void runPreview(src, since());
    },
  );

  const selectedCount = createMemo(
    () => selectedUpdateIds().length + selectedInsertIndices().length,
  );

  function toggleUpdate(id: number) {
    setSelectedUpdateIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function toggleInsert(idx: number) {
    setSelectedInsertIndices((prev) =>
      prev.includes(idx) ? prev.filter((item) => item !== idx) : [...prev, idx],
    );
  }

  async function handleApply() {
    const data = preview();
    if (!data || selectedCount() === 0 || applying()) return;

    const updateSet = new Set(selectedUpdateIds());
    const insertSet = new Set(selectedInsertIndices());
    const updates = data.updates.filter((u) => updateSet.has(u.existingId));
    const inserts = data.inserts.filter((_, idx) => insertSet.has(idx));

    setApplying(true);
    setError('');
    try {
      const res = await props.client.applyEmailSync({ updates, inserts });
      props.onApplied(res);
    } catch (err) {
      if (err instanceof WorkbenchApiError) {
        setError(`${err.code}: ${err.message}`);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to apply email sync');
      }
    } finally {
      setApplying(false);
    }
  }

  return (
    <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div
        ref={dialogRef}
        class="modal sync-modal"
        data-testid="modal-email-sync"
        role="dialog"
        aria-modal="true"
        aria-label={`Sync ${sourceLabel()} Preview`}
      >
        <div class="modal-head">
          <div>
            <h2>Sync {sourceLabel()} — Preview</h2>
            <p>
              Dry-run scan of {sourceLabel()} messages against your local SQLite application log.
              Review before applying.
            </p>
          </div>
          <button type="button" class="btn" onClick={() => props.onClose()}>
            Close
          </button>
        </div>

        <div class="modal-body">
          <div class="sync-controls">
            <label class="sync-since-label" for="sync-since-input">
              <span>Since</span>
              <input
                id="sync-since-input"
                type="date"
                class="input"
                data-testid="sync-since-input"
                value={since()}
                onInput={(e) => setSince(e.currentTarget.value)}
              />
            </label>
            <button
              type="button"
              class="btn btn-sm"
              data-testid="btn-sync-rescan"
              disabled={loading() || applying()}
              onClick={() => void runPreview(props.source, since())}
            >
              {loading() ? 'Scanning...' : 'Re-scan'}
            </button>
          </div>

          <Show when={error()}>
            {(msg) => (
              <div class="error-banner sync-error" data-testid="sync-error-banner">
                {msg()}
              </div>
            )}
          </Show>

          <Show when={loading()}>
            <div class="sync-empty">Scanning {sourceLabel()} mailbox...</div>
          </Show>

          <Show when={!loading() && preview()}>
            {(data) => (
              <>
                <div class="sync-summary">
                  <span>
                    Scanned <strong>{data().scannedMessages}</strong> messages
                  </span>
                  <span>
                    Classified <strong>{data().classifiedEvents}</strong> job events
                  </span>
                  <span>
                    Already tracked <strong>{data().alreadyTracked}</strong>
                  </span>
                  <span>
                    Proposed <strong>{data().updates.length}</strong> updates,{' '}
                    <strong>{data().inserts.length}</strong> new
                  </span>
                </div>

                <Show when={data().updates.length === 0 && data().inserts.length === 0}>
                  <div class="sync-empty">
                    No new applications or status changes found in {sourceLabel()} since {since()}.
                  </div>
                </Show>

                <Show when={data().updates.length > 0}>
                  <section class="sync-section">
                    <div class="sync-section-head">
                      <h3>Proposed Status Updates ({data().updates.length})</h3>
                      <div class="btn-row">
                        <button
                          type="button"
                          class="btn btn-sm"
                          onClick={() =>
                            setSelectedUpdateIds(data().updates.map((u) => u.existingId))
                          }
                        >
                          Select all
                        </button>
                        <button
                          type="button"
                          class="btn btn-sm"
                          onClick={() => setSelectedUpdateIds([])}
                        >
                          None
                        </button>
                      </div>
                    </div>
                    <div class="sync-list">
                      <For each={data().updates}>
                        {(u) => {
                          const checked = () => selectedUpdateIds().includes(u.existingId);
                          return (
                            <label class="sync-row">
                              <input
                                type="checkbox"
                                checked={checked()}
                                onChange={() => toggleUpdate(u.existingId)}
                              />
                              <div class="sync-row-main">
                                <div class="sync-row-title">
                                  <span class="mono">#{u.existingId}</span>{' '}
                                  <strong>{u.company}</strong> — {u.role}
                                </div>
                                <div class="sync-row-meta">
                                  <span>
                                    {u.fromStatus} → <strong>{u.toStatus}</strong>
                                  </span>
                                  <span>{u.eventDate}</span>
                                  <span class="sync-row-subj">{u.subject}</span>
                                </div>
                              </div>
                            </label>
                          );
                        }}
                      </For>
                    </div>
                  </section>
                </Show>

                <Show when={data().inserts.length > 0}>
                  <section class="sync-section">
                    <div class="sync-section-head">
                      <h3>Proposed New Applications ({data().inserts.length})</h3>
                      <div class="btn-row">
                        <button
                          type="button"
                          class="btn btn-sm"
                          onClick={() =>
                            setSelectedInsertIndices(data().inserts.map((_, idx) => idx))
                          }
                        >
                          Select all
                        </button>
                        <button
                          type="button"
                          class="btn btn-sm"
                          onClick={() => setSelectedInsertIndices([])}
                        >
                          None
                        </button>
                      </div>
                    </div>
                    <div class="sync-list">
                      <For each={data().inserts}>
                        {(ins, idx) => {
                          const checked = () => selectedInsertIndices().includes(idx());
                          return (
                            <label class="sync-row">
                              <input
                                type="checkbox"
                                checked={checked()}
                                onChange={() => toggleInsert(idx())}
                              />
                              <div class="sync-row-main">
                                <div class="sync-row-title">
                                  <strong>{ins.company}</strong> — {ins.role}
                                </div>
                                <div class="sync-row-meta">
                                  <span>{ins.date}</span>
                                  <span>
                                    Status: <strong>{ins.status}</strong>
                                  </span>
                                  <span>via {ins.via}</span>
                                  <span class="sync-row-subj">{ins.subject}</span>
                                </div>
                              </div>
                            </label>
                          );
                        }}
                      </For>
                    </div>
                  </section>
                </Show>
              </>
            )}
          </Show>
        </div>

        <div class="modal-foot">
          <span class="group-label">
            Only checked items are written to SQLite (`source='email-sync'`).
          </span>
          <div class="btn-row">
            <button type="button" class="btn" onClick={() => props.onClose()} disabled={applying()}>
              Cancel
            </button>
            <button
              type="button"
              class="btn btn-primary"
              data-testid="btn-sync-apply"
              disabled={loading() || applying() || selectedCount() === 0}
              onClick={() => void handleApply()}
            >
              {applying() ? 'Applying...' : `Apply Selected (${selectedCount()})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
