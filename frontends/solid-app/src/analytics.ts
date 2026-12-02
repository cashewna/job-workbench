export type OutcomeBucket =
  | 'no_reply'
  | 'screening'
  | 'interview'
  | 'offer'
  | 'rejected_after_interview'
  | 'rejected'
  | 'withdrawn'
  | 'evaluated';

export interface ApplicationAnalyticsRow {
  num: number;
  date: string;
  company: string;
  role: string;
  status: string;
  hasEvidence: boolean;
}

export interface MonthlyPoint {
  month: string;
  sent: number;
  pending: number;
  progressed: number;
  rejected: number;
  evaluated: number;
}

export interface FunnelMetrics {
  totalLogged: number;
  sent: number;
  evaluated: number;
  withEvidence: number;
  counts: Record<OutcomeBucket, number>;
  responseRatePct: number;
  monthlySeries: MonthlyPoint[];
}

export type SankeyFilterKey = OutcomeBucket | 'interviewed_all';

export interface SankeyNode {
  id: string;
  bucket: OutcomeBucket;
  filterKey: SankeyFilterKey;
  stage: 1 | 2;
  labelAnchor: 'right' | 'above';
  label: string;
  count: number;
  pct: number;
  x: number;
  y: number;
  width: number;
  height: number;
  tone: 'neutral' | 'info' | 'success' | 'danger' | 'warning' | 'purple';
}

export interface SankeyRibbon {
  id: string;
  bucket: OutcomeBucket;
  filterKey: SankeyFilterKey;
  stage: 1 | 2;
  path: string;
  tone: SankeyNode['tone'];
  count: number;
  pct: number;
  label: string;
}

export interface SankeyLayout {
  total: number;
  leftX: number;
  leftY: number;
  leftWidth: number;
  leftHeight: number;
  leftLabel: string;
  nodes: SankeyNode[];
  ribbons: SankeyRibbon[];
}

const OUTCOME_ORDER: readonly {
  bucket: OutcomeBucket;
  prefix: string;
  tone: SankeyNode['tone'];
}[] = [
  { bucket: 'no_reply', prefix: 'No reply', tone: 'warning' },
  { bucket: 'screening', prefix: 'Screening / OA', tone: 'info' },
  { bucket: 'interview', prefix: 'Interview', tone: 'success' },
  { bucket: 'offer', prefix: 'Offer', tone: 'success' },
  { bucket: 'rejected_after_interview', prefix: 'Rejected after interview', tone: 'danger' },
  { bucket: 'rejected', prefix: 'Rejected without interview', tone: 'danger' },
  { bucket: 'withdrawn', prefix: 'Withdrawn', tone: 'neutral' },
  { bucket: 'evaluated', prefix: 'Evaluated (not sent)', tone: 'purple' },
];

/** Maps free-text application statuses into canonical funnel outcome buckets. */
export function classifyOutcome(status: string): OutcomeBucket {
  const s = status.trim().toLowerCase();
  if (!s || s === 'applied' || s === 'pending' || s === 'submitted' || s.includes('no reply')) {
    return 'no_reply';
  }
  if (
    (s.includes('reject') || s.includes('unsuccessful') || s.includes('declin')) &&
    !s.includes('without interview') &&
    (s.includes('interview') || s.includes('onsite') || s.includes('final'))
  ) {
    return 'rejected_after_interview';
  }
  if (s.includes('reject') || s.includes('unsuccessful') || s.includes('declin')) {
    return 'rejected';
  }
  if (s.includes('offer') || s.includes('accept')) {
    return 'offer';
  }
  if (s.includes('interview') || s.includes('onsite') || s.includes('final')) {
    return 'interview';
  }
  if (s.includes('screen') || s.includes('phone') || s === 'oa' || s.includes('assessment')) {
    return 'screening';
  }
  if (s.includes('withdraw')) {
    return 'withdrawn';
  }
  if (s.includes('evaluat') || s.includes('review')) {
    return 'evaluated';
  }
  return 'no_reply';
}

/** Computes pipeline counts, response rate, and chronological monthly series. */
export function computeFunnelMetrics(rows: readonly ApplicationAnalyticsRow[]): FunnelMetrics {
  const counts: Record<OutcomeBucket, number> = {
    no_reply: 0,
    screening: 0,
    interview: 0,
    offer: 0,
    rejected_after_interview: 0,
    rejected: 0,
    withdrawn: 0,
    evaluated: 0,
  };

  let withEvidence = 0;
  const byMonth = new Map<string, MonthlyPoint>();

  for (const r of rows) {
    if (r.hasEvidence) withEvidence++;
    const bucket = classifyOutcome(r.status);
    counts[bucket]++;

    const month = r.date && r.date.length >= 7 ? r.date.slice(0, 7) : 'Unknown';
    let point = byMonth.get(month);
    if (!point) {
      point = { month, sent: 0, pending: 0, progressed: 0, rejected: 0, evaluated: 0 };
      byMonth.set(month, point);
    }

    if (bucket === 'evaluated') {
      point.evaluated++;
    } else {
      point.sent++;
      if (bucket === 'no_reply' || bucket === 'withdrawn') point.pending++;
      else if (bucket === 'rejected' || bucket === 'rejected_after_interview') point.rejected++;
      else point.progressed++;
    }
  }

  const totalLogged = rows.length;
  const evaluated = counts.evaluated;
  const sent = totalLogged - evaluated;
  const responded =
    counts.screening +
    counts.interview +
    counts.offer +
    counts.rejected_after_interview +
    counts.rejected;
  const responseRatePct = sent > 0 ? Math.round((responded / sent) * 1000) / 10 : 0;

  const monthlySeries = Array.from(byMonth.values()).sort((a, b) =>
    a.month.localeCompare(b.month),
  );

  return {
    totalLogged,
    sent,
    evaluated,
    withEvidence,
    counts,
    responseRatePct,
    monthlySeries,
  };
}

/** Matches a row's outcome bucket against a Sankey node/ribbon filter key. */
export function matchesSankeyFilter(
  bucket: OutcomeBucket,
  filter: SankeyFilterKey | '',
): boolean {
  if (!filter) return true;
  if (filter === 'interviewed_all') {
    return (
      bucket === 'interview' ||
      bucket === 'offer' ||
      bucket === 'rejected_after_interview'
    );
  }
  return bucket === filter;
}

function makeRibbonPath(
  x0: number,
  srcTop: number,
  srcBot: number,
  x1: number,
  dstTop: number,
  dstBot: number,
): string {
  const cx = (x0 + x1) / 2;
  return [
    `M ${x0.toFixed(1)} ${srcTop.toFixed(1)}`,
    `C ${cx.toFixed(1)} ${srcTop.toFixed(1)}, ${cx.toFixed(1)} ${dstTop.toFixed(1)}, ${x1.toFixed(1)} ${dstTop.toFixed(1)}`,
    `L ${x1.toFixed(1)} ${dstBot.toFixed(1)}`,
    `C ${cx.toFixed(1)} ${dstBot.toFixed(1)}, ${cx.toFixed(1)} ${srcBot.toFixed(1)}, ${x0.toFixed(1)} ${srcBot.toFixed(1)}`,
    'Z',
  ].join(' ');
}

const POST_INTERVIEW_SPECS: readonly {
  bucket: OutcomeBucket;
  prefix: string;
  tone: SankeyNode['tone'];
}[] = [
  { bucket: 'interview', prefix: 'In progress', tone: 'success' },
  { bucket: 'offer', prefix: 'Offer', tone: 'success' },
  { bucket: 'rejected_after_interview', prefix: 'Rejected after interview', tone: 'danger' },
];

const DIRECT_STAGE1_BEFORE_INTERVIEW: readonly {
  bucket: OutcomeBucket;
  prefix: string;
  tone: SankeyNode['tone'];
}[] = [
  { bucket: 'no_reply', prefix: 'No reply', tone: 'warning' },
  { bucket: 'rejected', prefix: 'Rejected without interview', tone: 'danger' },
  { bucket: 'screening', prefix: 'Screening / OA', tone: 'info' },
];

const DIRECT_STAGE1_AFTER_INTERVIEW: readonly {
  bucket: OutcomeBucket;
  prefix: string;
  tone: SankeyNode['tone'];
}[] = [
  { bucket: 'withdrawn', prefix: 'Withdrawn', tone: 'neutral' },
  { bucket: 'evaluated', prefix: 'Evaluated (not sent)', tone: 'purple' },
];

/** Computes SVG coordinates and cubic Bezier ribbon paths for the application Sankey funnel. */
export function buildSankeyLayout(
  metrics: FunnelMetrics,
  opts: { width: number; height: number; includeEvaluated: boolean },
): SankeyLayout {
  const total = opts.includeEvaluated ? metrics.totalLogged : metrics.sent;
  const barWidth = 14;
  const interviewedTotal =
    metrics.counts.interview +
    metrics.counts.offer +
    metrics.counts.rejected_after_interview;

  if (interviewedTotal === 0) {
    const leftX = 164;
    const rightX = Math.max(leftX + 180, opts.width - 220);
    const topPad = 18;
    const bottomPad = 18;
    const nodeGap = 12;

    const activeSpecs = OUTCOME_ORDER.filter(
      (spec) => (opts.includeEvaluated || spec.bucket !== 'evaluated') && metrics.counts[spec.bucket] > 0,
    );

    const availHeight = Math.max(60, opts.height - topPad - bottomPad);
    const totalGap = Math.max(0, activeSpecs.length - 1) * nodeGap;
    const drawableHeight = Math.max(40, availHeight - totalGap);

    if (total === 0 || activeSpecs.length === 0) {
      return {
        total: 0,
        leftX,
        leftY: topPad,
        leftWidth: barWidth,
        leftHeight: 0,
        leftLabel: opts.includeEvaluated ? 'Logged: 0' : 'Job applications sent: 0',
        nodes: [],
        ribbons: [],
      };
    }

    const leftHeight = drawableHeight;
    const leftY = topPad;
    const nodes: SankeyNode[] = [];
    const ribbons: SankeyRibbon[] = [];

    let srcCursor = leftY;
    let dstCursor = topPad;

    for (let i = 0; i < activeSpecs.length; i++) {
      const spec = activeSpecs[i]!;
      const count = metrics.counts[spec.bucket];
      const ratio = count / total;
      const rawH = ratio * drawableHeight;
      const nodeH = Math.max(8, rawH);
      const pct = Math.round(ratio * 1000) / 10;

      const srcTop = srcCursor;
      const srcBot = i === activeSpecs.length - 1 ? leftY + leftHeight : srcTop + rawH;
      srcCursor = srcBot;

      const dstTop = dstCursor;
      const dstBot = dstTop + nodeH;
      dstCursor = dstBot + nodeGap;

      const label = `${spec.prefix}: ${count}`;
      nodes.push({
        id: spec.bucket,
        bucket: spec.bucket,
        filterKey: spec.bucket,
        stage: 1,
        labelAnchor: 'right',
        label,
        count,
        pct,
        x: rightX,
        y: dstTop,
        width: barWidth,
        height: nodeH,
        tone: spec.tone,
      });
      ribbons.push({
        id: `ribbon-${spec.bucket}`,
        bucket: spec.bucket,
        filterKey: spec.bucket,
        stage: 1,
        path: makeRibbonPath(leftX + barWidth, srcTop, srcBot, rightX, dstTop, dstBot),
        tone: spec.tone,
        count,
        pct,
        label,
      });
    }

    return {
      total,
      leftX,
      leftY,
      leftWidth: barWidth,
      leftHeight,
      leftLabel: opts.includeEvaluated
        ? `Total logged: ${total}`
        : `Job applications sent: ${total}`,
      nodes,
      ribbons,
    };
  }

  // 3-stage branched layout: Column 0 (sent) -> Column 1 (Interviewed) -> Column 2 (outcomes)
  const leftX = 156;
  const rightX = Math.max(leftX + 280, opts.width - 224);
  const midX = Math.round((leftX + barWidth + rightX) / 2 - barWidth / 2);
  const topPad = 24;
  const bottomPad = 18;
  const nodeGap = 12;
  const childGap = 8;

  const beforeItems = DIRECT_STAGE1_BEFORE_INTERVIEW.filter(
    (s) => metrics.counts[s.bucket] > 0,
  );
  const childItems = POST_INTERVIEW_SPECS.filter(
    (s) => metrics.counts[s.bucket] > 0,
  );
  const afterItems = DIRECT_STAGE1_AFTER_INTERVIEW.filter(
    (s) => (opts.includeEvaluated || s.bucket !== 'evaluated') && metrics.counts[s.bucket] > 0,
  );

  const terminalCount = beforeItems.length + childItems.length + afterItems.length;
  if (total === 0 || terminalCount === 0) {
    return {
      total: 0,
      leftX,
      leftY: topPad,
      leftWidth: barWidth,
      leftHeight: 0,
      leftLabel: opts.includeEvaluated ? 'Logged: 0' : 'Job applications sent: 0',
      nodes: [],
      ribbons: [],
    };
  }

  const interviewedHeadroom = beforeItems.length > 0 ? 22 : 0;
  const gapSum =
    Math.max(0, beforeItems.length - 1) * nodeGap +
    (beforeItems.length > 0 ? nodeGap + interviewedHeadroom : 0) +
    Math.max(0, childItems.length - 1) * childGap +
    (afterItems.length > 0 ? nodeGap : 0) +
    Math.max(0, afterItems.length - 1) * nodeGap;

  const availHeight = Math.max(80, opts.height - topPad - bottomPad);
  const drawableHeight = Math.max(48, availHeight - gapSum);

  const leftHeight = drawableHeight;
  const leftY = topPad;
  const nodes: SankeyNode[] = [];
  const ribbons: SankeyRibbon[] = [];

  let srcCursor = leftY;
  let dstCursor = topPad;

  const pushDirectItem = (
    spec: { bucket: OutcomeBucket; prefix: string; tone: SankeyNode['tone'] },
    isLastOverall: boolean,
  ) => {
    const count = metrics.counts[spec.bucket];
    const ratio = count / total;
    const rawH = ratio * drawableHeight;
    const nodeH = Math.max(10, rawH);
    const pct = Math.round(ratio * 1000) / 10;

    const srcTop = srcCursor;
    const srcBot = isLastOverall ? leftY + leftHeight : srcTop + rawH;
    srcCursor = srcBot;

    const dstTop = dstCursor;
    const dstBot = dstTop + nodeH;
    dstCursor = dstBot + nodeGap;

    const label = `${spec.prefix}: ${count}`;
    nodes.push({
      id: spec.bucket,
      bucket: spec.bucket,
      filterKey: spec.bucket,
      stage: 1,
      labelAnchor: 'right',
      label,
      count,
      pct,
      x: rightX,
      y: dstTop,
      width: barWidth,
      height: nodeH,
      tone: spec.tone,
    });
    ribbons.push({
      id: `ribbon-${spec.bucket}`,
      bucket: spec.bucket,
      filterKey: spec.bucket,
      stage: 1,
      path: makeRibbonPath(leftX + barWidth, srcTop, srcBot, rightX, dstTop, dstBot),
      tone: spec.tone,
      count,
      pct,
      label,
    });
  };

  for (const spec of beforeItems) {
    pushDirectItem(spec, false);
  }

  if (beforeItems.length > 0) {
    dstCursor += interviewedHeadroom;
  }

  // Intermediate Interviewed node & Stage 2 child fan-out
  const intRatio = interviewedTotal / total;
  const intRawH = intRatio * drawableHeight;
  const midH = Math.max(10, intRawH);
  const intPct = Math.round(intRatio * 1000) / 10;

  const intSrcTop = srcCursor;
  const intSrcBot = afterItems.length === 0 ? leftY + leftHeight : intSrcTop + intRawH;
  srcCursor = intSrcBot;

  const childGroupTop = dstCursor;
  const childEntries = childItems.map((spec) => {
    const count = metrics.counts[spec.bucket];
    const rawH = (count / total) * drawableHeight;
    const nodeH = Math.max(10, rawH);
    const pct = Math.round((count / total) * 1000) / 10;
    const dstTop = dstCursor;
    const dstBot = dstTop + nodeH;
    dstCursor = dstBot + childGap;
    return { spec, count, pct, dstTop, dstBot, nodeH };
  });

  const lastChild = childEntries[childEntries.length - 1]!;
  const childGroupBot = lastChild.dstBot;
  dstCursor = childGroupBot + nodeGap;

  const midY = childGroupTop + Math.max(0, (childGroupBot - childGroupTop - midH) / 2);
  const intLabel = `Interviewed: ${interviewedTotal}`;

  nodes.push({
    id: 'interviewed',
    bucket: 'interview',
    filterKey: 'interviewed_all',
    stage: 1,
    labelAnchor: 'above',
    label: intLabel,
    count: interviewedTotal,
    pct: intPct,
    x: midX,
    y: midY,
    width: barWidth,
    height: midH,
    tone: 'success',
  });

  ribbons.push({
    id: 'ribbon-interviewed',
    bucket: 'interview',
    filterKey: 'interviewed_all',
    stage: 1,
    path: makeRibbonPath(leftX + barWidth, intSrcTop, intSrcBot, midX, midY, midY + midH),
    tone: 'success',
    count: interviewedTotal,
    pct: intPct,
    label: intLabel,
  });

  let midCursor = midY;
  for (let i = 0; i < childEntries.length; i++) {
    const entry = childEntries[i]!;
    const shareH = (entry.count / interviewedTotal) * midH;
    const mTop = midCursor;
    const mBot = i === childEntries.length - 1 ? midY + midH : mTop + shareH;
    midCursor = mBot;

    const label = `${entry.spec.prefix}: ${entry.count}`;
    nodes.push({
      id: entry.spec.bucket,
      bucket: entry.spec.bucket,
      filterKey: entry.spec.bucket,
      stage: 2,
      labelAnchor: 'right',
      label,
      count: entry.count,
      pct: entry.pct,
      x: rightX,
      y: entry.dstTop,
      width: barWidth,
      height: entry.nodeH,
      tone: entry.spec.tone,
    });
    ribbons.push({
      id: `ribbon-${entry.spec.bucket}`,
      bucket: entry.spec.bucket,
      filterKey: entry.spec.bucket,
      stage: 2,
      path: makeRibbonPath(
        midX + barWidth,
        mTop,
        mBot,
        rightX,
        entry.dstTop,
        entry.dstBot,
      ),
      tone: entry.spec.tone,
      count: entry.count,
      pct: entry.pct,
      label,
    });
  }

  for (let i = 0; i < afterItems.length; i++) {
    pushDirectItem(afterItems[i]!, i === afterItems.length - 1);
  }

  return {
    total,
    leftX,
    leftY,
    leftWidth: barWidth,
    leftHeight,
    leftLabel: opts.includeEvaluated
      ? `Total logged: ${total}`
      : `Job applications sent: ${total}`,
    nodes,
    ribbons,
  };
}
