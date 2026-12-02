import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import type {
  JobRecord,
  ProfileResponse,
  ResumeFile,
  TriageStatus,
  WorkbenchApiClient,
} from '@job-workbench/api-client';
import {
  TEMPLATE_KEYS,
  buildQuickPitch,
  buildQuickSwapCoverLetter,
  templateForJob,
  type QuickSwapTemplateKey,
} from '@job-workbench/quick-apply';

interface JobInspectorProps {
  job: JobRecord | null;
  client: WorkbenchApiClient;
  profile: ProfileResponse | null;
  resumes: ResumeFile[];
  homeLabel: string;
  metroLabel: string;
  busy: boolean;
  onTriage: (jobId: string, status: TriageStatus) => void;
  onLogApply: (job: JobRecord) => void;
  onOpenQuickSwap: (job: JobRecord) => void;
  onOpenIntel: (job: JobRecord) => void;
  onIntelSaved: (updated: JobRecord) => void;
  onNotify: (msg: string) => void;
}

type InspectorTab = 'quickswap' | 'intel' | 'overview';
type QuickSwapDocView = 'coverLetter' | 'pitch';

export function JobInspector(props: JobInspectorProps) {
  const [activeTab, setActiveTab] = createSignal<InspectorTab>('quickswap');
  const [qsDocView, setQsDocView] = createSignal<QuickSwapDocView>('coverLetter');
  const [templateKey, setTemplateKey] = createSignal<QuickSwapTemplateKey>('Tech');
  const [pitch, setPitch] = createSignal('');
  const [coverLetter, setCoverLetter] = createSignal('');

  const [salaryLabel, setSalaryLabel] = createSignal('');
  const [fitScoreOvr, setFitScoreOvr] = createSignal('');
  const [jdSummary, setJdSummary] = createSignal('');
  const [savingIntel, setSavingIntel] = createSignal(false);
  const [intelError, setIntelError] = createSignal('');

  let lastJobId: string | undefined;
  let lastProfile: ProfileResponse | null | undefined;

  createEffect(
    () => [props.job, props.profile] as const,
    ([job, prof]) => {
      if (!job) {
        lastJobId = undefined;
        return;
      }
      if (job.id === lastJobId && prof === lastProfile) return;
      lastJobId = job.id;
      lastProfile = prof;

      const tpl = templateForJob(job);
      setTemplateKey(tpl);
      setPitch(buildQuickPitch(tpl, job.company, job.role, job.location, prof));
      setCoverLetter(
        buildQuickSwapCoverLetter(tpl, job.company, job.role, job.location, undefined, prof),
      );
      setSalaryLabel(job.salary || '');
      setFitScoreOvr(String(job.fitScore));
      setJdSummary(job.note || '');
      setIntelError('');
    },
  );

  function handleTemplateChange(nextTpl: QuickSwapTemplateKey) {
    const job = props.job;
    if (!job) return;
    setTemplateKey(nextTpl);
    setPitch(buildQuickPitch(nextTpl, job.company, job.role, job.location, props.profile));
    setCoverLetter(
      buildQuickSwapCoverLetter(nextTpl, job.company, job.role, job.location, undefined, props.profile),
    );
  }

  async function copyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      props.onNotify(`Copied ${label}.`);
    } catch {
      props.onNotify(`Clipboard unavailable; copy ${label} from the box.`);
    }
  }

  async function saveInlineIntel(e: SubmitEvent) {
    e.preventDefault();
    const job = props.job;
    if (!job) return;
    setSavingIntel(true);
    setIntelError('');
    try {
      const parsedFit = fitScoreOvr().trim() === '' ? null : Number(fitScoreOvr());
      const updated = await props.client.upsertIntel(job.id, {
        salaryLabel: salaryLabel().trim(),
        jdSummary: jdSummary().trim(),
        fitScoreOvr: parsedFit !== null && Number.isFinite(parsedFit) ? parsedFit : null,
        source: 'workbench-inspector',
      });
      props.onIntelSaved(updated);
    } catch (err) {
      setIntelError(err instanceof Error ? err.message : 'Failed to save intel');
    } finally {
      setSavingIntel(false);
    }
  }

  const matchedResume = createMemo(() => {
    const job = props.job;
    if (!job) return null;
    return (
      props.resumes.find(
        (r) => r.key.toLowerCase() === job.resumeTrack.toLowerCase(),
      ) ?? props.resumes[0] ?? null
    );
  });

  return (
    <aside class="inspector-pane" data-testid="job-inspector" aria-label="Job Inspector">
      <Show
        when={props.job}
        fallback={
          <div class="empty-state">
            Select a job from the queue to inspect scores, Quick-Swap cover letter, and JD intel.
          </div>
        }
      >
        {(job) => {
          const primaryLink = () => job().links[0]?.url;
          const ratingHigh = () => job().rating >= 4.4;
          return (
            <>
              <div class="inspector-scroll">
                <div class="insp-head">
                  <div style={{ 'min-width': 0, flex: 1 }}>
                    <h2 class="insp-title">
                      <Show when={primaryLink()} fallback={job().role}>
                        {(href) => (
                          <a href={href()} target="_blank" rel="noreferrer">
                            {job().role}
                          </a>
                        )}
                      </Show>
                    </h2>
                    <div class="insp-sub insp-sub-primary">
                      <strong>{job().company}</strong>
                      <span class="meta-sep" aria-hidden="true">·</span>
                      <span>{job().location}</span>
                      <Show when={job().hills}>
                        <span class="meta-sep" aria-hidden="true">·</span>
                        <span class="meta-local">{props.homeLabel}</span>
                      </Show>
                      <Show when={!job().hills && job().metroCbd}>
                        <span class="meta-sep" aria-hidden="true">·</span>
                        <span>{props.metroLabel}</span>
                      </Show>
                      <span class="meta-sep" aria-hidden="true">·</span>
                      <span>{job().sector}</span>
                    </div>
                    <Show when={job().salary || job().workType || job().trackerStatus}>
                      <div class="insp-sub-secondary">
                        <Show when={job().salary}>
                          {(s) => <span class="meta-pay">{s()}</span>}
                        </Show>
                        <Show when={job().salary && job().workType}>
                          <span class="meta-sep" aria-hidden="true">·</span>
                        </Show>
                        <Show when={job().workType}>
                          {(w) => <span>{w()}</span>}
                        </Show>
                        <Show when={job().trackerStatus}>
                          {(status) => (
                            <>
                              <Show when={job().salary || job().workType}>
                                <span class="meta-sep" aria-hidden="true">·</span>
                              </Show>
                              <span
                                class="meta-quiet"
                                title={
                                  status().toLowerCase() === 'evaluated'
                                    ? 'In Application Tracker — reviewed/evaluated, not yet applied'
                                    : `Application Tracker status: ${status()}`
                                }
                              >
                                {status().toLowerCase() === 'applied'
                                  ? `Applied${job().trackerNum ? ` #${job().trackerNum}` : ''}`
                                  : `Tracker${job().trackerNum ? ` #${job().trackerNum}` : ''}: ${status()}${status().toLowerCase() === 'evaluated' ? ' (not yet applied)' : ''}`}
                              </span>
                            </>
                          )}
                        </Show>
                      </div>
                    </Show>
                  </div>
                  <Show when={primaryLink()}>
                    {(href) => (
                      <a
                        class="btn btn-xs"
                        href={href()}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open {job().links[0]?.portal || 'Portal'} &nearr;
                      </a>
                    )}
                  </Show>
                </div>

                <div class="insp-score-strip">
                  <div class="insp-score-item">
                    <span class="insp-score-label">Rating</span>
                    <strong class={`insp-score-num${ratingHigh() ? ' is-high' : ''}`}>
                      {job().rating.toFixed(1)}
                    </strong>
                    <span class="insp-score-denom">/ 5.0</span>
                  </div>
                  <div class="insp-score-item">
                    <span class="insp-score-label">Fit</span>
                    <strong class="insp-score-num">{job().fitScore.toFixed(1)}</strong>
                    <span class="insp-score-denom">/ 5.0</span>
                  </div>
                  <div class="insp-score-item">
                    <span class="insp-score-label">Transit</span>
                    <strong class="insp-score-num">{job().locScore.toFixed(1)}</strong>
                    <span class="insp-score-denom">/ 5.0</span>
                  </div>
                </div>

                <div class="insp-tabs" role="tablist" aria-label="Inspector views">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab() === 'quickswap' ? 'true' : 'false'}
                    class={`insp-tab${activeTab() === 'quickswap' ? ' active' : ''}`}
                    data-testid="inspector-tab-quickswap"
                    onClick={() => setActiveTab('quickswap')}
                  >
                    Quick-Swap Kit
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab() === 'intel' ? 'true' : 'false'}
                    class={`insp-tab${activeTab() === 'intel' ? ' active' : ''}`}
                    data-testid="inspector-tab-intel"
                    title="Manually override salary, fit score (1.2-5.0), or JD summary notes; recomputes composite rating"
                    onClick={() => setActiveTab('intel')}
                  >
                    JD Intel Override
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab() === 'overview' ? 'true' : 'false'}
                    class={`insp-tab${activeTab() === 'overview' ? ' active' : ''}`}
                    data-testid="inspector-tab-overview"
                    onClick={() => setActiveTab('overview')}
                  >
                    Links &amp; Metadata
                  </button>
                </div>

                <Show when={activeTab() === 'quickswap'}>
                  <div class="insp-panel insp-panel-fill">
                    <div class="insp-panel-head">
                      <div class="btn-row">
                        <span>Template:</span>
                        <select
                          class="select"
                          aria-label="Inspector template"
                          value={templateKey()}
                          onChange={(e) =>
                            handleTemplateChange(e.currentTarget.value as QuickSwapTemplateKey)
                          }
                        >
                          <For each={TEMPLATE_KEYS}>
                            {(key) => <option value={key}>{key}</option>}
                          </For>
                        </select>
                        <Show when={matchedResume()}>
                          {(res) => (
                            <a
                              class="btn btn-xs btn-ghost"
                              href={props.client.resumeUrl(res().file)}
                              target="_blank"
                              rel="noreferrer"
                              title={res().file}
                            >
                              Resume: {res().key} &nearr;
                            </a>
                          )}
                        </Show>
                      </div>
                      <div class="btn-row">
                        <button
                          type="button"
                          class={`btn btn-xs${qsDocView() === 'pitch' ? ' btn-primary' : ''}`}
                          onClick={() => void copyText(pitch(), 'screening pitch')}
                        >
                          Copy Pitch
                        </button>
                        <button
                          type="button"
                          class={`btn btn-xs${qsDocView() === 'coverLetter' ? ' btn-primary' : ''}`}
                          onClick={() => void copyText(coverLetter(), 'cover letter')}
                        >
                          Copy Cover Letter
                        </button>
                      </div>
                    </div>

                    <div class="seg-subtabs" role="tablist" aria-label="Quick-Swap document">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={qsDocView() === 'coverLetter' ? 'true' : 'false'}
                        class={`seg-subtab${qsDocView() === 'coverLetter' ? ' active' : ''}`}
                        data-testid="inspector-qs-tab-cover-letter"
                        onClick={() => setQsDocView('coverLetter')}
                      >
                        Cover Letter
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={qsDocView() === 'pitch' ? 'true' : 'false'}
                        class={`seg-subtab${qsDocView() === 'pitch' ? ' active' : ''}`}
                        data-testid="inspector-qs-tab-pitch"
                        onClick={() => setQsDocView('pitch')}
                      >
                        Screening Pitch
                      </button>
                    </div>

                    <Show when={qsDocView() === 'coverLetter'}>
                      <div class="field insp-editor-field">
                        <label for="insp-cover-letter" class="sr-only">Cover Letter</label>
                        <textarea
                          id="insp-cover-letter"
                          class="insp-textarea-fill"
                          rows={14}
                          value={coverLetter()}
                          onInput={(e) => setCoverLetter(e.currentTarget.value)}
                        />
                      </div>
                    </Show>

                    <Show when={qsDocView() === 'pitch'}>
                      <div class="field insp-editor-field">
                        <div class="insp-panel-head">
                          <label for="insp-pitch">Quick Screening Pitch</label>
                          <span class="group-label">Short intro for SEEK / portal screening questions</span>
                        </div>
                        <textarea
                          id="insp-pitch"
                          rows={6}
                          value={pitch()}
                          onInput={(e) => setPitch(e.currentTarget.value)}
                        />
                      </div>
                    </Show>
                  </div>
                </Show>

                <Show when={activeTab() === 'intel'}>
                  <form class="insp-panel" onSubmit={(e) => void saveInlineIntel(e)}>
                    <div class="field-grid">
                      <div class="field">
                        <label for="insp-salary">Salary Label</label>
                        <input
                          id="insp-salary"
                          class="input"
                          value={salaryLabel()}
                          onInput={(e) => setSalaryLabel(e.currentTarget.value)}
                        />
                      </div>
                      <div class="field">
                        <label for="insp-fit-ovr">Fit Score Override (1.2-5.0)</label>
                        <input
                          id="insp-fit-ovr"
                          class="input"
                          type="number"
                          step="0.1"
                          min="1.2"
                          max="5"
                          value={fitScoreOvr()}
                          onInput={(e) => setFitScoreOvr(e.currentTarget.value)}
                        />
                      </div>
                    </div>

                    <div class="field">
                      <label for="insp-jd-summary">JD Summary &amp; Notes</label>
                      <textarea
                        id="insp-jd-summary"
                        rows={6}
                        value={jdSummary()}
                        onInput={(e) => setJdSummary(e.currentTarget.value)}
                      />
                    </div>

                    <Show when={intelError()}>
                      {(msg) => <div class="error-banner">{msg()}</div>}
                    </Show>

                    <div class="modal-foot">
                      <span class="group-label">Recomputes composite rating on save.</span>
                      <button
                        type="submit"
                        class="btn btn-primary"
                        disabled={savingIntel()}
                      >
                        {savingIntel() ? 'Saving...' : 'Save Intel'}
                      </button>
                    </div>
                  </form>
                </Show>

                <Show when={activeTab() === 'overview'}>
                  <div class="insp-panel">
                    <div class="card-meta-foot">
                      <span>{job().sector}</span>
                      <span class="meta-sep" aria-hidden="true">·</span>
                      <span>Track: {job().resumeTrack}</span>
                      <span class="meta-sep" aria-hidden="true">·</span>
                      <span>CL: {job().clMode}</span>
                      <Show when={job().timing}>
                        {(t) => (
                          <>
                            <span class="meta-sep" aria-hidden="true">·</span>
                            <span>{t()}</span>
                          </>
                        )}
                      </Show>
                      <Show when={job().fresh}><span class="tag tag-fresh">Fresh</span></Show>
                      <Show when={job().urgent}><span class="tag tag-warn">Urgent</span></Show>
                      <Show when={job().licenceRisk}>
                        <span
                          class="tag tag-warn"
                          title="Job listing mentions a driver's licence or vehicle requirement — flag for public-transit commuters"
                        >
                          Licence check
                        </span>
                      </Show>
                    </div>
                    <Show when={job().note}>
                      {(note) => (
                        <p style={{ margin: 0, color: 'var(--fg-secondary)' }}>{note()}</p>
                      )}
                    </Show>
                    <div class="field">
                      <span class="group-label">Portal Links</span>
                      <div class="btn-row">
                        <For each={job().links}>
                          {(link) => (
                            <a
                              class="btn btn-xs"
                              href={link.url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {link.portal || link.label} &nearr;
                            </a>
                          )}
                        </For>
                      </div>
                    </div>
                  </div>
                </Show>
              </div>

              <footer class="insp-footer">
                <div class="btn-row">
                  <button
                    type="button"
                    class="btn btn-danger-outline"
                    title="Skip (X)"
                    disabled={props.busy}
                    onClick={() => props.onTriage(job().id, 'Skip')}
                  >
                    Skip
                  </button>
                  <button
                    type="button"
                    class={`btn${job().triageStatus === 'Saved' ? ' btn-active' : ''}`}
                    title="Save (S)"
                    disabled={props.busy}
                    onClick={() => props.onTriage(job().id, 'Saved')}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    class={`btn${job().triageStatus === 'Todo' ? ' btn-active' : ''}`}
                    title="Todo (T)"
                    disabled={props.busy}
                    onClick={() => props.onTriage(job().id, 'Todo')}
                  >
                    Todo
                  </button>
                </div>
                <div class="btn-row">
                  <button
                    type="button"
                    class="btn"
                    title="Open Quick-Swap drawer (Q)"
                    onClick={() => props.onOpenQuickSwap(job())}
                  >
                    Pop Out Kit
                  </button>
                  <button
                    type="button"
                    class="btn"
                    title="Open JD Intel modal (I)"
                    onClick={() => props.onOpenIntel(job())}
                  >
                    Pop Out Intel
                  </button>
                  <button
                    type="button"
                    class="btn btn-primary"
                    title="Log Apply (A)"
                    onClick={() => props.onLogApply(job())}
                  >
                    Log Apply
                  </button>
                </div>
              </footer>
            </>
          );
        }}
      </Show>
    </aside>
  );
}
