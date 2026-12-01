import { useEffect, useState } from 'react';
import {
  WorkbenchApiClient,
  type EffortPdfResponse,
  type EffortReportResponse,
} from '@job-workbench/api-client';

interface EffortModalProps {
  client: WorkbenchApiClient;
  heading?: string;
  onClose: () => void;
}

export function EffortModal({ client, heading, onClose }: EffortModalProps) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [report, setReport] = useState<EffortReportResponse | null>(null);
  const [pdfMeta, setPdfMeta] = useState<EffortPdfResponse | null>(null);
  const [listOnly, setListOnly] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadReport(qFrom = from, qTo = to) {
    setBusy(true);
    setErrorMsg('');
    try {
      const data = await client.getEffort(qFrom || undefined, qTo || undefined);
      setReport(data);
      if (!qFrom) setFrom(data.from);
      if (!qTo) setTo(data.to);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load effort report');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void loadReport('', '');
  }, []);

  async function handleCompilePdf() {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await client.compileEffortPdf({
        from: from || undefined,
        to: to || undefined,
        listOnly,
      });
      setPdfMeta(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to compile effort PDF');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" data-testid="modal-effort" role="dialog" aria-modal="true" aria-label={heading || 'Job Search Effort Report'}>
        <div className="modal-head">
          <div>
            <h2>{heading || 'Job Search Effort Report'} &amp; PDF</h2>
            <p>Review applications within the reporting window and compile a Typst evidence pack (&lt; 3 MiB).</p>
          </div>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="filter-row">
          <div className="btn-row">
            <label className="field">
              <span>From</span>
              <input
                type="date"
                className="input"
                style={{ minWidth: '140px' }}
                data-testid="effort-from"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label className="field">
              <span>To</span>
              <input
                type="date"
                className="input"
                style={{ minWidth: '140px' }}
                data-testid="effort-to"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
          </div>

          <div className="btn-row">
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
              <input
                type="checkbox"
                checked={listOnly}
                onChange={(e) => setListOnly(e.target.checked)}
              />
              List only
            </label>
            <button
              type="button"
              className="btn"
              data-testid="btn-refresh-effort"
              disabled={busy}
              onClick={() => void loadReport(from, to)}
            >
              Refresh Report
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="btn-compile-pdf"
              disabled={busy}
              onClick={() => void handleCompilePdf()}
            >
              Compile Typst PDF
            </button>
          </div>
        </div>

        {errorMsg ? <div className="error-banner">{errorMsg}</div> : null}

        {report ? (
          <div className="notice-box" data-testid="effort-total">
            Total in window: <strong>{report.total}</strong> · With evidence:{' '}
            <strong>{report.withEvidence}</strong> · Missing evidence:{' '}
            <strong>{report.missingEvidence}</strong> ({report.from} to {report.to})
          </div>
        ) : null}

        {pdfMeta ? (
          <div className="notice-box ok">
            <div className="btn-row" style={{ justifyContent: 'space-between' }}>
              <span data-testid="effort-pdf-meta">
                Compiled {pdfMeta.filename} ({(pdfMeta.sizeBytes / 1024).toFixed(1)} KiB · underLimit:{' '}
                {String(pdfMeta.underLimit)} · listOnly: {String(pdfMeta.listOnly)} · fallbackApplied:{' '}
                {String(pdfMeta.fallbackApplied)})
              </span>
              <a
                className="btn btn-primary"
                data-testid="effort-pdf-link"
                href={client.effortPdfUrl(pdfMeta.filename)}
                target="_blank"
                rel="noreferrer"
              >
                Download Effort PDF
              </a>
            </div>
          </div>
        ) : null}

        <div style={{ overflowX: 'auto' }}>
          <table className="effort-table" data-testid="effort-table">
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
              {(report?.rows ?? []).map((row) => (
                <tr key={`${row.num}-${row.date}-${row.company}`} data-testid="effort-row">
                  <td>{row.num}</td>
                  <td>{row.date}</td>
                  <td>{row.company}</td>
                  <td>{row.role}</td>
                  <td>{row.via}</td>
                  <td>{row.status}</td>
                  <td>
                    {row.evidenceLinks.length > 0 ? (
                      <div className="btn-row">
                        {row.evidenceLinks.map((ev) => (
                          <a
                            key={ev.href}
                            data-testid="effort-evidence-link"
                            href={client.url(ev.href)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {ev.file}
                          </a>
                        ))}
                      </div>
                    ) : (
                      <span className="group-label">{row.evidence.state}</span>
                    )}
                  </td>
                </tr>
              ))}
              {report && report.rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="empty-state">
                    No applications in this date window.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
