import { useEffect, useState } from 'react';
import type { JobRecord, ProfileResponse } from '@job-workbench/api-client';
import {
  TEMPLATE_KEYS,
  buildQuickPitch,
  buildQuickSwapCoverLetter,
  templateForJob,
  type QuickSwapTemplateKey,
} from '@job-workbench/quick-apply';

interface QuickSwapDrawerProps {
  job: JobRecord;
  profile: ProfileResponse | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function QuickSwapDrawer({ job, profile, onClose, onNotify }: QuickSwapDrawerProps) {
  const [templateKey, setTemplateKey] = useState<QuickSwapTemplateKey>(() => templateForJob(job));
  const [coverLetter, setCoverLetter] = useState(() =>
    buildQuickSwapCoverLetter(templateForJob(job), job.company, job.role, job.location, undefined, profile),
  );
  const [pitch, setPitch] = useState(() =>
    buildQuickPitch(templateForJob(job), job.company, job.role, job.location, profile),
  );

  useEffect(() => {
    const nextTpl = templateForJob(job);
    setTemplateKey(nextTpl);
    setCoverLetter(buildQuickSwapCoverLetter(nextTpl, job.company, job.role, job.location, undefined, profile));
    setPitch(buildQuickPitch(nextTpl, job.company, job.role, job.location, profile));
  }, [job, profile]);

  function handleTemplateChange(nextTpl: QuickSwapTemplateKey) {
    setTemplateKey(nextTpl);
    setCoverLetter(buildQuickSwapCoverLetter(nextTpl, job.company, job.role, job.location, undefined, profile));
    setPitch(buildQuickPitch(nextTpl, job.company, job.role, job.location, profile));
  }

  async function copyCoverLetter() {
    try {
      await navigator.clipboard.writeText(coverLetter);
      onNotify('Copied Quick-Swap cover letter.');
    } catch {
      onNotify('Clipboard unavailable; select and copy from the box.');
    }
  }

  return (
    <div className="drawer-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" data-testid="drawer-quick-swap" aria-label="Quick-Swap Cover Letter">
        <div className="modal-head">
          <div>
            <h2>Quick-Swap Kit</h2>
            <p>
              {job.company} · {job.role} ({job.resumeTrack})
            </p>
          </div>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="field">
          <label htmlFor="qs-template-select">Template</label>
          <select
            id="qs-template-select"
            className="select"
            data-testid="qs-template-select"
            value={templateKey}
            onChange={(e) => handleTemplateChange(e.target.value as QuickSwapTemplateKey)}
          >
            {TEMPLATE_KEYS.map((key) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="qs-pitch-text">Quick Screening Pitch</label>
          <textarea
            id="qs-pitch-text"
            rows={4}
            data-testid="qs-pitch"
            value={pitch}
            onChange={(e) => setPitch(e.target.value)}
          />
        </div>

        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="qs-cl-text">Cover Letter</label>
          <textarea
            id="qs-cl-text"
            rows={16}
            data-testid="qs-cover-letter"
            value={coverLetter}
            onChange={(e) => setCoverLetter(e.target.value)}
          />
        </div>

        <div className="modal-foot">
          <span className="group-label">Track PDF: {job.resumeTrack}</span>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" data-testid="btn-copy-cl" onClick={() => void copyCoverLetter()}>
              Copy Cover Letter
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
