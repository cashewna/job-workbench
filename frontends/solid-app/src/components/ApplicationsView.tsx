import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import type { EmailSyncApplyResponse, EffortRow, WorkbenchApiClient } from '@job-workbench/api-client';
import {
  buildSankeyLayout,
  classifyOutcome,
  computeFunnelMetrics,
  matchesSankeyFilter,
  type ApplicationAnalyticsRow,
  type OutcomeBucket,
  type SankeyFilterKey,
} from '../analytics.ts';
import { EmailSyncModal } from './EmailSyncModal.tsx';

interface ApplicationsViewProps {
  client: WorkbenchApiClient;
  refreshTick: number;
  onOpenLogApply: () => void;
  onApplicationsChanged?: () => void;
}

type SortKey = 'num' | 'date' | 'company' | 'role' | 'status';

function shiftDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

function toAnalyticsRow(r: EffortRow): ApplicationAnalyticsRow {
  return {
    num: r.num,
    date: r.date,
    company: r.company,
    role: r.role,
    status: r.status,
    hasEvidence: r.evidence.files.length > 0,
  };
}

const APPLICATION_STATUS_OPTIONS = [
  'Evaluated',
  'Applied',
  'Screening',
  'Interview',
  'Rejected after interview',
  'Offer',
  'Rejected',
  'Withdrawn',
] as const;

function statusTagClass(bucket: OutcomeBucket): string {
  if (bucket === 'rejected' || bucket === 'rejected_after_interview') return 'tag-danger';
  if (bucket === 'interview' || bucket === 'offer') return 'tag-fresh';
  if (bucket === 'screening') return 'tag-applied';
  if (bucket === 'evaluated') return 'tag-tracker';
  if (bucket === 'no_reply') return 'tag-warn';
  return '';
}

export function ApplicationsView(props: ApplicationsViewProps) {
  const [from, setFrom] = createSignal('2000-01-01');
  const [to, setTo] = createSignal('2099-12-31');
  const [preset, setPreset] = createSignal<'all' | '90d' | '30d' | 'custom'>('all');
  const [rows, setRows] = createSignal<EffortRow[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [errorMsg, setErrorMsg] = createSignal('');
  const [syncSource, setSyncSource] = createSignal<'gmail' | 'stalwart' | null>(null);
  const [syncNotice, setSyncNotice] = createSignal('');
  const [savingIds, setSavingIds] = createSignal<number[]>([]);

  const [includeEvaluated, setIncludeEvaluated] = createSignal(false);
  const [bucketFilter, setBucketFilter] = createSignal<SankeyFilterKey | ''>('');
  const [monthFilter, setMonthFilter] = createSignal('');
  const [search, setSearch] = createSignal('');
  const [sortKey, setSortKey] = createSignal<SortKey>('date');
  const [sortAsc, setSortAsc] = createSignal(false);

  let reqSeq = 0;

  createEffect(
    () => syncNotice(),
    (msg) => {
      if (!msg) return;
      const id = window.setTimeout(() => setSyncNotice(''), 6000);
      return () => window.clearTimeout(id);
    },
  );

  async function loadApplications(qFrom = from(), qTo = to()) {
    const seq = ++reqSeq;
    setLoading(true);
    setErrorMsg('');
    try {
      const data = await props.client.getEffort(qFrom || undefined, qTo || undefined);
      if (seq !== reqSeq) return;
      setRows(data.rows);
    } catch (err) {
      if (seq !== reqSeq) return;
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load applications');
    } finally {
      if (seq === reqSeq) setLoading(false);
    }
  }

  createEffect(
    () => [props.refreshTick, from(), to()] as const,
    ([, qFrom, qTo]) => {
      void loadApplications(qFrom, qTo);
    },
  );

  async function handleStatusChange(item: EffortRow, nextStatus: string) {
    if (nextStatus === item.status) return;
    const prevStatus = item.status;
    setErrorMsg('');
    setSavingIds((prev) => (prev.includes(item.num) ? prev : [...prev, item.num]));
    setRows((prev) =>
      prev.map((row) => (row.num === item.num ? { ...row, status: nextStatus } : row)),
    );
    try {
      const res = await props.client.updateApplicationStatus(item.num, { status: nextStatus });
      setSyncNotice(`Updated #${item.num} ${item.company}: ${res.fromStatus} → ${res.toStatus}`);
      props.onApplicationsChanged?.();
    } catch (err) {
      setRows((prev) =>
        prev.map((row) => (row.num === item.num ? { ...row, status: prevStatus } : row)),
      );
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update status');
    } finally {
      setSavingIds((prev) => prev.filter((id) => id !== item.num));
    }
  }

  function applyPreset(next: 'all' | '90d' | '30d') {
    setPreset(next);
    if (next === 'all') {
      setFrom('2000-01-01');
      setTo('2099-12-31');
    } else if (next === '90d') {
      setFrom(shiftDaysIso(90));
      setTo(shiftDaysIso(0));
    } else {
      setFrom(shiftDaysIso(30));
      setTo(shiftDaysIso(0));
    }
  }

  const metrics = createMemo(() => computeFunnelMetrics(rows().map(toAnalyticsRow)));

  const sankey = createMemo(() =>
    buildSankeyLayout(metrics(), {
      width: 720,
      height: 260,
      includeEvaluated: includeEvaluated(),
    }),
  );

  const monthlyBars = createMemo(() => {
    const series = metrics().monthlySeries;
    const maxVal = Math.max(
      1,
      ...series.map((p) => p.sent + (includeEvaluated() ? p.evaluated : 0)),
    );
    return { series, maxVal };
  });

  const filteredRows = createMemo(() => {
    const q = search().trim().toLowerCase();
    const bFilter = bucketFilter();
    const mFilter = monthFilter();
    const key = sortKey();
    const asc = sortAsc();

    const list = rows().filter((r) => {
      if (bFilter && !matchesSankeyFilter(classifyOutcome(r.status), bFilter)) return false;
      if (mFilter && !r.date.startsWith(mFilter)) return false;
      if (
        q &&
        !r.company.toLowerCase().includes(q) &&
        !r.role.toLowerCase().includes(q) &&
        !r.status.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      if (key === 'num') cmp = a.num - b.num;
      else if (key === 'date') cmp = a.date.localeCompare(b.date) || a.num - b.num;
      else if (key === 'company') cmp = a.company.localeCompare(b.company);
      else if (key === 'role') cmp = a.role.localeCompare(b.role);
      else cmp = a.status.localeCompare(b.status);
      return asc ? cmp : -cmp;
    });
  });

  function toggleSort(nextKey: SortKey) {
    if (sortKey() === nextKey) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(nextKey);
      setSortAsc(nextKey === 'company' || nextKey === 'role' || nextKey === 'status');
    }
  }

  function sortIndicator(key: SortKey) {
    if (sortKey() !== key) return '';
    return sortAsc() ? ' ▲' : ' ▼';
  }

  return (
    <main class="analytics-shell" data-testid="applications-view">
      <div class="analytics-head">
        <div>
          <h2 class="analytics-title">Applications &amp; Analytics</h2>
          <p class="analytics-sub">
            Live SQLite application log, outcome Sankey funnel, and monthly submission trend.
          </p>
        </div>

        <div class="btn-row">
          <div class="seg-subtabs" role="group" aria-label="Date range presets">
            <button
              type="button"
              class={`seg-subtab${preset() === 'all' ? ' active' : ''}`}
              onClick={() => applyPreset('all')}
            >
              All Time
            </button>
            <button
              type="button"
              class={`seg-subtab${preset() === '90d' ? ' active' : ''}`}
              onClick={() => applyPreset('90d')}
            >
              Last 90d
            </button>
            <button
              type="button"
              class={`seg-subtab${preset() === '30d' ? ' active' : ''}`}
              onClick={() => applyPreset('30d')}
            >
              Last 30d
            </button>
          </div>

          <input
            type="date"
            class="input"
            aria-label="From date"
            value={from()}
            onInput={(e) => {
              setPreset('custom');
              setFrom(e.currentTarget.value);
            }}
          />
          <input
            type="date"
            class="input"
            aria-label="To date"
            value={to()}
            onInput={(e) => {
              setPreset('custom');
              setTo(e.currentTarget.value);
            }}
          />
          <button
            type="button"
            class="btn btn-sm"
            onClick={() => void loadApplications(from(), to())}
            disabled={loading()}
          >
            {loading() ? 'Loading...' : 'Refresh'}
          </button>
          <button
            type="button"
            class="btn btn-sm"
            data-testid="btn-sync-gmail"
            onClick={() => {
              setSyncNotice('');
              setSyncSource('gmail');
            }}
          >
            Sync Gmail
          </button>
          <button
            type="button"
            class="btn btn-sm"
            data-testid="btn-sync-stalwart"
            onClick={() => {
              setSyncNotice('');
              setSyncSource('stalwart');
            }}
          >
            Sync Stalwart
          </button>
          <a
            class="btn btn-sm"
            href={props.client.trackerMdUrl()}
            download="applications.md"
          >
            Export Tracker MD
          </a>
          <button
            type="button"
            class="btn btn-sm btn-primary"
            onClick={() => props.onOpenLogApply()}
          >
            + Log Application
          </button>
        </div>
      </div>

      <Show when={syncNotice()}>
        {(msg) => (
          <div class="sync-notice" data-testid="sync-notice" role="status">
            <span>{msg()}</span>
            <button
              type="button"
              class="btn btn-xs btn-ghost"
              aria-label="Dismiss notice"
              onClick={() => setSyncNotice('')}
            >
              ×
            </button>
          </div>
        )}
      </Show>

      <Show when={errorMsg()}>
        {(msg) => <div class="error-banner">{msg()}</div>}
      </Show>

      <div class="analytics-strip" data-testid="analytics-summary">
        <div class="insp-score-item">
          <span class="insp-score-label">Total Logged</span>
          <strong class="insp-score-num">{metrics().totalLogged}</strong>
        </div>
        <div class="insp-score-item">
          <span class="insp-score-label">Sent</span>
          <strong class="insp-score-num">{metrics().sent}</strong>
        </div>
        <div class="insp-score-item">
          <span class="insp-score-label">Evaluated</span>
          <strong class="insp-score-num">{metrics().evaluated}</strong>
        </div>
        <div class="insp-score-item">
          <span class="insp-score-label">No Reply</span>
          <strong class="insp-score-num">{metrics().counts.no_reply}</strong>
        </div>
        <div class="insp-score-item">
          <span class="insp-score-label">Screening / Interview</span>
          <strong class="insp-score-num is-high">
            {metrics().counts.screening +
              metrics().counts.interview +
              metrics().counts.rejected_after_interview}
          </strong>
        </div>
        <div class="insp-score-item">
          <span class="insp-score-label">Offers</span>
          <strong class="insp-score-num is-high">{metrics().counts.offer}</strong>
        </div>
        <div class="insp-score-item">
          <span class="insp-score-label">Rejected</span>
          <strong class="insp-score-num">
            {metrics().counts.rejected + metrics().counts.rejected_after_interview}
          </strong>
        </div>
        <div class="insp-score-item">
          <span class="insp-score-label">Response Rate</span>
          <strong class="insp-score-num">{metrics().responseRatePct.toFixed(1)}%</strong>
        </div>
        <div class="insp-score-item">
          <span class="insp-score-label">With Evidence</span>
          <strong class="insp-score-num">{metrics().withEvidence}</strong>
        </div>
      </div>

      <div class="charts-grid">
        <section class="chart-card" aria-label="Application outcome Sankey funnel">
          <div class="chart-card-head">
            <div>
              <h3>Application Outcome Funnel</h3>
              <span class="meta-quiet">Click a flow or node to filter the table below</span>
            </div>
            <label class="chart-toggle">
              <input
                type="checkbox"
                checked={includeEvaluated()}
                onChange={(e) => setIncludeEvaluated(e.currentTarget.checked)}
              />
              <span>Include Evaluated ({metrics().evaluated})</span>
            </label>
          </div>

          <Show
            when={sankey().total > 0}
            fallback={<div class="empty-state">No applications in selected window.</div>}
          >
            <svg
              class="sankey-svg"
              data-testid="chart-sankey"
              viewBox="0 0 720 260"
              role="img"
              aria-label="Sankey funnel of job applications sent to outcomes"
            >
              <For each={sankey().ribbons}>
                {(ribbon) => {
                  const toggle = () =>
                    setBucketFilter((prev) => (prev === ribbon.filterKey ? '' : ribbon.filterKey));
                  return (
                    <path
                      d={ribbon.path}
                      class={`sankey-ribbon tone-${ribbon.tone}${bucketFilter() === ribbon.filterKey ? ' is-active' : ''}`}
                      tabindex={0}
                      role="button"
                      aria-label={`Filter by ${ribbon.label} (${ribbon.pct}%)`}
                      aria-pressed={bucketFilter() === ribbon.filterKey ? 'true' : 'false'}
                      onClick={toggle}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggle();
                        }
                      }}
                    >
                      <title>{`${ribbon.label} (${ribbon.pct}%)`}</title>
                    </path>
                  );
                }}
              </For>

              <rect
                x={sankey().leftX}
                y={sankey().leftY}
                width={sankey().leftWidth}
                height={sankey().leftHeight}
                rx="2"
                class="sankey-source-bar"
              />
              <text
                x={sankey().leftX - 10}
                y={sankey().leftY + sankey().leftHeight / 2}
                text-anchor="end"
                dominant-baseline="middle"
                class="sankey-label"
              >
                {sankey().leftLabel}
              </text>

              <For each={sankey().nodes}>
                {(node) => {
                  const fullLabel = `${node.label} (${node.pct}%)`;
                  const pillW = Math.max(112, fullLabel.length * 6.8 + 14);
                  const midX = node.x + node.width / 2;
                  return (
                    <g
                      class={`sankey-node tone-${node.tone}${bucketFilter() === node.filterKey ? ' is-active' : ''}`}
                      data-testid={`sankey-node-${node.id}`}
                      tabindex={0}
                      role="button"
                      aria-label={`Filter by ${fullLabel}`}
                      aria-pressed={bucketFilter() === node.filterKey ? 'true' : 'false'}
                      onClick={() =>
                        setBucketFilter((prev) => (prev === node.filterKey ? '' : node.filterKey))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setBucketFilter((prev) =>
                            prev === node.filterKey ? '' : node.filterKey,
                          );
                        }
                      }}
                    >
                      <rect
                        x={node.x}
                        y={node.y}
                        width={node.width}
                        height={node.height}
                        rx="2"
                      />
                      <Show
                        when={node.labelAnchor === 'above'}
                        fallback={
                          <text
                            x={node.x + node.width + 10}
                            y={node.y + node.height / 2}
                            text-anchor="start"
                            dominant-baseline="middle"
                            class="sankey-label"
                          >
                            {fullLabel}
                          </text>
                        }
                      >
                        <rect
                          x={midX - pillW / 2}
                          y={node.y - 21}
                          width={pillW}
                          height={17}
                          rx="4"
                          class="sankey-label-pill"
                        />
                        <text
                          x={midX}
                          y={node.y - 12}
                          text-anchor="middle"
                          dominant-baseline="middle"
                          class="sankey-label sankey-label-mid"
                        >
                          {fullLabel}
                        </text>
                      </Show>
                    </g>
                  );
                }}
              </For>
            </svg>
          </Show>
        </section>

        <section class="chart-card" aria-label="Applications by month">
          <div class="chart-card-head">
            <div>
              <h3>Applications by Month</h3>
              <span class="meta-quiet">Click a month bar to filter rows</span>
            </div>
            <span class="meta-quiet">{monthlyBars().series.length} month(s)</span>
          </div>

          <Show
            when={monthlyBars().series.length > 0}
            fallback={<div class="empty-state">No monthly data in selected window.</div>}
          >
            <svg
              class="monthly-svg"
              data-testid="chart-monthly"
              viewBox="0 0 560 240"
              role="img"
              aria-label="Bar chart of applications by month"
            >
              {(() => {
                const { series, maxVal } = monthlyBars();
                const padLeft = 36;
                const padRight = 16;
                const padTop = 22;
                const padBottom = 34;
                const plotW = 560 - padLeft - padRight;
                const plotH = 240 - padTop - padBottom;
                const step = plotW / Math.max(1, series.length);
                const barW = Math.min(36, Math.max(10, step * 0.62));

                return (
                  <>
                    <line
                      x1={padLeft}
                      y1={padTop + plotH}
                      x2={560 - padRight}
                      y2={padTop + plotH}
                      class="chart-axis"
                    />
                    <For each={series}>
                      {(pt, idx) => {
                        const x = padLeft + idx() * step + (step - barW) / 2;
                        const evalCount = includeEvaluated() ? pt.evaluated : 0;
                        const totalVal = pt.sent + evalCount;
                        const scale = plotH / maxVal;

                        const pendingH = pt.pending * scale;
                        const progH = pt.progressed * scale;
                        const rejH = pt.rejected * scale;
                        const evalH = evalCount * scale;

                        const yBase = padTop + plotH;
                        const yPending = yBase - pendingH;
                        const yProg = yPending - progH;
                        const yRej = yProg - rejH;
                        const yEval = yRej - evalH;
                        const isSelected = () => monthFilter() === pt.month;

                        return (
                          <g
                            class={`monthly-bar-group${isSelected() ? ' is-active' : ''}`}
                            tabindex={0}
                            role="button"
                            aria-label={`Filter by ${pt.month}: ${pt.sent} sent`}
                            aria-pressed={isSelected() ? 'true' : 'false'}
                            onClick={() =>
                              setMonthFilter((prev) => (prev === pt.month ? '' : pt.month))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setMonthFilter((prev) => (prev === pt.month ? '' : pt.month));
                              }
                            }}
                          >
                            <title>
                              {`${pt.month}: ${pt.sent} sent (${pt.pending} pending, ${pt.progressed} interview/offer, ${pt.rejected} rejected)${pt.evaluated ? `, ${pt.evaluated} evaluated` : ''}`}
                            </title>
                            <Show when={pendingH > 0}>
                              <rect x={x} y={yPending} width={barW} height={pendingH} class="bar-pending" />
                            </Show>
                            <Show when={progH > 0}>
                              <rect x={x} y={yProg} width={barW} height={progH} class="bar-progressed" />
                            </Show>
                            <Show when={rejH > 0}>
                              <rect x={x} y={yRej} width={barW} height={rejH} class="bar-rejected" />
                            </Show>
                            <Show when={evalH > 0}>
                              <rect x={x} y={yEval} width={barW} height={evalH} class="bar-evaluated" />
                            </Show>
                            <Show when={totalVal > 0}>
                              <text
                                x={x + barW / 2}
                                y={Math.max(12, yEval - 5)}
                                text-anchor="middle"
                                class="chart-val-label"
                              >
                                {totalVal}
                              </text>
                            </Show>
                            <text
                              x={x + barW / 2}
                              y={yBase + 16}
                              text-anchor="middle"
                              class="chart-axis-label"
                            >
                              {series.length > 8 ? pt.month.slice(2) : pt.month}
                            </text>
                          </g>
                        );
                      }}
                    </For>
                  </>
                );
              })()}
            </svg>
            <div class="chart-legend" aria-label="Monthly chart legend">
              <span class="chart-legend-item">
                <span class="chart-legend-swatch pending" aria-hidden="true" />
                Pending
              </span>
              <span class="chart-legend-item">
                <span class="chart-legend-swatch progressed" aria-hidden="true" />
                Interview / Offer
              </span>
              <span class="chart-legend-item">
                <span class="chart-legend-swatch rejected" aria-hidden="true" />
                Rejected
              </span>
              <Show when={includeEvaluated()}>
                <span class="chart-legend-item">
                  <span class="chart-legend-swatch evaluated" aria-hidden="true" />
                  Evaluated
                </span>
              </Show>
            </div>
          </Show>
        </section>
      </div>

      <section class="chart-card" aria-label="Applied jobs log">
        <div class="chart-card-head">
          <div class="btn-row">
            <h3 style={{ margin: 0 }}>Application Log</h3>
            <span class="meta-count">{filteredRows().length} shown</span>
            <Show when={bucketFilter()}>
              {(bf) => (
                <button
                  type="button"
                  class="filter-chip"
                  onClick={() => setBucketFilter('')}
                  aria-label={`Remove outcome filter ${bf()}`}
                >
                  Outcome: {bf()} ×
                </button>
              )}
            </Show>
            <Show when={monthFilter()}>
              {(mf) => (
                <button
                  type="button"
                  class="filter-chip"
                  onClick={() => setMonthFilter('')}
                  aria-label={`Remove month filter ${mf()}`}
                >
                  Month: {mf()} ×
                </button>
              )}
            </Show>
            <Show when={bucketFilter() || monthFilter() || search()}>
              <button
                type="button"
                class="btn btn-xs"
                onClick={() => {
                  setBucketFilter('');
                  setMonthFilter('');
                  setSearch('');
                }}
              >
                Clear filters
              </button>
            </Show>
          </div>
          <input
            type="search"
            class="input search-input"
            placeholder="Filter company, role, status..."
            value={search()}
            onInput={(e) => setSearch(e.currentTarget.value)}
          />
        </div>

        <div class="apps-table-wrap">
          <table class="effort-table apps-table" data-testid="applications-table">
            <thead>
              <tr>
                <th aria-sort={sortKey() === 'num' ? (sortAsc() ? 'ascending' : 'descending') : 'none'}>
                  <button
                    type="button"
                    class="th-sort"
                    title="Permanent tracker ID (stable for evidence folders and reports)"
                    onClick={() => toggleSort('num')}
                  >
                    ID{sortIndicator('num')}
                  </button>
                </th>
                <th aria-sort={sortKey() === 'date' ? (sortAsc() ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" class="th-sort" onClick={() => toggleSort('date')}>
                    Date{sortIndicator('date')}
                  </button>
                </th>
                <th aria-sort={sortKey() === 'company' ? (sortAsc() ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" class="th-sort" onClick={() => toggleSort('company')}>
                    Company{sortIndicator('company')}
                  </button>
                </th>
                <th aria-sort={sortKey() === 'role' ? (sortAsc() ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" class="th-sort" onClick={() => toggleSort('role')}>
                    Role{sortIndicator('role')}
                  </button>
                </th>
                <th aria-sort={sortKey() === 'status' ? (sortAsc() ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" class="th-sort" onClick={() => toggleSort('status')}>
                    Status{sortIndicator('status')}
                  </button>
                </th>
                <th>Evidence</th>
              </tr>
            </thead>
            <tbody>
              <Show
                when={filteredRows().length > 0}
                fallback={
                  <tr>
                    <td colspan={6} class="table-empty-cell">
                      No applications match the active filters.
                    </td>
                  </tr>
                }
              >
                <For each={filteredRows()}>
                {(item) => {
                  const bucket = () => classifyOutcome(item.status);
                  return (
                    <tr>
                      <td class="mono-cell">{item.num}</td>
                      <td class="mono-cell">{item.date}</td>
                      <td><strong>{item.company}</strong></td>
                      <td>
                        <Show when={item.url} fallback={item.role}>
                          {(href) => (
                            <a href={href()} target="_blank" rel="noreferrer">
                              {item.role}
                            </a>
                          )}
                        </Show>
                      </td>
                      <td>
                        <select
                          class={`status-select ${statusTagClass(bucket())}`}
                          data-testid={`app-status-select-${item.num}`}
                          aria-label={`Status for ${item.company} - ${item.role}`}
                          value={item.status}
                          disabled={savingIds().includes(item.num)}
                          onChange={(e) => void handleStatusChange(item, e.currentTarget.value)}
                        >
                          <Show
                            when={
                              !APPLICATION_STATUS_OPTIONS.some((opt) => opt === item.status)
                            }
                          >
                            <option value={item.status}>{item.status}</option>
                          </Show>
                          <For each={APPLICATION_STATUS_OPTIONS}>
                            {(opt) => <option value={opt}>{opt}</option>}
                          </For>
                        </select>
                      </td>
                      <td>
                        <Show
                          when={item.evidenceLinks.length > 0}
                          fallback={<span class="meta-quiet">—</span>}
                        >
                          <div class="btn-row">
                            <For each={item.evidenceLinks}>
                              {(ev) => (
                                <a class="meta-link" href={ev.href} target="_blank" rel="noreferrer">
                                  {ev.file}
                                </a>
                              )}
                            </For>
                          </div>
                        </Show>
                      </td>
                    </tr>
                  );
                }}
              </For>
              </Show>
            </tbody>
          </table>
        </div>
      </section>

      <Show when={syncSource()}>
        {(src) => (
          <EmailSyncModal
            source={src()}
            client={props.client}
            onClose={() => setSyncSource(null)}
            onApplied={(res: EmailSyncApplyResponse) => {
              const label = src() === 'gmail' ? 'Gmail' : 'Stalwart';
              setSyncSource(null);
              setSyncNotice(
                `Synced ${label}: ${res.appliedUpdates} status update${res.appliedUpdates === 1 ? '' : 's'}, ${res.appliedInserts} new application${res.appliedInserts === 1 ? '' : 's'}.`,
              );
              void loadApplications(from(), to());
              props.onApplicationsChanged?.();
            }}
          />
        )}
      </Show>
    </main>
  );
}
