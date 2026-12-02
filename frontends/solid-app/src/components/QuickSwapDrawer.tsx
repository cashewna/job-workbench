import { For, createEffect, createSignal } from 'solid-js';
import type { JobRecord, ProfileResponse } from '@job-workbench/api-client';
import {
  TEMPLATE_KEYS,
  buildQuickPitch,
  buildQuickSwapCoverLetter,
  templateForJob,
  type QuickSwapTemplateKey,
} from '@job-workbench/quick-apply';
import { useDialogFocus } from '../utils/dialogFocus.ts';

interface QuickSwapDrawerProps {
  job: JobRecord;
  profile: ProfileResponse | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function QuickSwapDrawer(props: QuickSwapDrawerProps) {
  const initialTpl = templateForJob(props.job);
  const [templateKey, setTemplateKey] = createSignal<QuickSwapTemplateKey>(initialTpl);
  const [coverLetter, setCoverLetter] = createSignal(
    buildQuickSwapCoverLetter(initialTpl, props.job.company, props.job.role, props.job.location, undefined, props.profile),
  );
  const [pitch, setPitch] = createSignal(
    buildQuickPitch(initialTpl, props.job.company, props.job.role, props.job.location, props.profile),
  );
  let drawerRef: HTMLElement | undefined;
  useDialogFocus(() => drawerRef);

  createEffect(
    () => [props.job, props.profile] as const,
    ([job, prof]) => {
      const nextTpl = templateForJob(job);
      setTemplateKey(nextTpl);
      setCoverLetter(buildQuickSwapCoverLetter(nextTpl, job.company, job.role, job.location, undefined, prof));
      setPitch(buildQuickPitch(nextTpl, job.company, job.role, job.location, prof));
    },
  );

  function handleTemplateChange(nextTpl: QuickSwapTemplateKey) {
    setTemplateKey(nextTpl);
    setCoverLetter(buildQuickSwapCoverLetter(nextTpl, props.job.company, props.job.role, props.job.location, undefined, props.profile));
    setPitch(buildQuickPitch(nextTpl, props.job.company, props.job.role, props.job.location, props.profile));
  }

  async function copyCoverLetter() {
    try {
      await navigator.clipboard.writeText(coverLetter());
      props.onNotify('Copied Quick-Swap cover letter.');
    } catch {
      props.onNotify('Clipboard unavailable; select and copy from the box.');
    }
  }

  return (
    <div class="drawer-backdrop" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <aside ref={drawerRef} class="drawer" data-testid="drawer-quick-swap" role="dialog" aria-modal="true" aria-label="Quick-Swap Cover Letter">
        <div class="modal-head">
          <div>
            <h2>Quick-Swap Kit</h2>
            <p>
              {props.job.company} · {props.job.role} ({props.job.resumeTrack})
            </p>
          </div>
          <button type="button" class="btn" onClick={() => props.onClose()}>
            Close
          </button>
        </div>

        <div class="field">
          <label for="qs-template-select">Template</label>
          <select
            id="qs-template-select"
            class="select"
            data-testid="qs-template-select"
            value={templateKey()}
            onChange={(e) => handleTemplateChange(e.currentTarget.value as QuickSwapTemplateKey)}
          >
            <For each={TEMPLATE_KEYS}>
              {(key) => <option value={key}>{key}</option>}
            </For>
          </select>
        </div>

        <div class="field">
          <label for="qs-pitch-text">Quick Screening Pitch</label>
          <textarea
            id="qs-pitch-text"
            rows={4}
            data-testid="qs-pitch"
            value={pitch()}
            onInput={(e) => setPitch(e.currentTarget.value)}
          />
        </div>

        <div class="field qs-cl-field">
          <label for="qs-cl-text">Cover Letter</label>
          <textarea
            id="qs-cl-text"
            rows={16}
            data-testid="qs-cover-letter"
            value={coverLetter()}
            onInput={(e) => setCoverLetter(e.currentTarget.value)}
          />
        </div>

        <div class="modal-foot">
          <span class="group-label">Track PDF: {props.job.resumeTrack}</span>
          <div class="btn-row">
            <button type="button" class="btn btn-primary" data-testid="btn-copy-cl" onClick={() => void copyCoverLetter()}>
              Copy Cover Letter
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
