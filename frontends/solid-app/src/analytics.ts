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

export interface SankeyNode {
  bucket: OutcomeBucket;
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
  bucket: OutcomeBucket;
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

/** Computes SVG coordinates and cubic Bezier ribbon paths for the application Sankey funnel. */
export function buildSankeyLayout(
  metrics: FunnelMetrics,
  opts: { width: number; height: number; includeEvaluated: boolean },
): SankeyLayout {
  const total = opts.includeEvaluated ? metrics.totalLogged : metrics.sent;
  const leftX = 164;
  const rightX = Math.max(leftX + 180, opts.width - 220);
  const barWidth = 14;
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

    const x0 = leftX + barWidth;
    const x1 = rightX;
    const cx = (x0 + x1) / 2;

    const path = [
      `M ${x0.toFixed(1)} ${srcTop.toFixed(1)}`,
      `C ${cx.toFixed(1)} ${srcTop.toFixed(1)}, ${cx.toFixed(1)} ${dstTop.toFixed(1)}, ${x1.toFixed(1)} ${dstTop.toFixed(1)}`,
      `L ${x1.toFixed(1)} ${dstBot.toFixed(1)}`,
      `C ${cx.toFixed(1)} ${dstBot.toFixed(1)}, ${cx.toFixed(1)} ${srcBot.toFixed(1)}, ${x0.toFixed(1)} ${srcBot.toFixed(1)}`,
      'Z',
    ].join(' ');

    const label = `${spec.prefix}: ${count}`;
    nodes.push({
      bucket: spec.bucket,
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
      bucket: spec.bucket,
      path,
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
