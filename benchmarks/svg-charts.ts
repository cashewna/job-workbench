/**
 * Zero-dependency SVG chart generators for job-workbench benchmark reports.
 * All charts render on an explicit light card background (#ffffff) with dark
 * ink (#0f172a) so they remain crisp in both light and dark Markdown viewers,
 * and every chart header explicitly states "(↓ Lower is better)" or
 * "(↑ Higher is better)".
 */

function escXml(str: unknown): string {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function niceVal(v: number | null | undefined, decimals = 1): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return 'n/a';
  const n = Number(v);
  return decimals === 0 ? Math.round(n).toLocaleString('en-US') : n.toFixed(decimals);
}

const PALETTE = {
  bg: '#ffffff',
  border: '#cbd5e1',
  grid: '#e2e8f0',
  text: '#0f172a',
  muted: '#475569',
  primary: '#2563eb',
  winner: '#059669',
  secondary: '#0891b2',
  tertiary: '#7c3aed',
  warn: '#d97706',
} as const;

const TARGET_COLOR: Record<string, string> = {
  'rust-axum': '#059669',
  'bun-hono': '#0891b2',
  'node-hono': '#0284c7',
  'quarkus-native': '#2563eb',
  'quarkus-jvm': '#6366f1',
  'spring-boot-native': '#7c3aed',
  'spring-boot-jvm': '#9333ea',
  solid: '#059669',
  angular: '#0284c7',
  react: '#7c3aed',
};

export interface ChartBarItem {
  key: string;
  label: string;
  value: number;
  color?: string;
}

export interface HorizontalBarChartOptions {
  title: string;
  directionText: string;
  subtitle: string;
  unit?: string;
  decimals?: number;
  items: ChartBarItem[];
  width?: number;
}

export function renderHorizontalBarChartSvg({
  title,
  directionText,
  subtitle,
  unit,
  decimals = 1,
  items,
  width = 820,
}: HorizontalBarChartOptions): string {
  const padL = 225;
  const padR = 110;
  const padT = 68;
  const padB = 26;
  const rowH = 34;
  const barH = 20;
  const plotW = width - padL - padR;
  const height = padT + items.length * rowH + padB;
  const maxVal = Math.max(1e-6, ...items.map((it) => (Number.isFinite(it.value) ? it.value : 0)));

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escXml(`${title} ${directionText}`)}">`,
    `  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="${PALETTE.bg}" stroke="${PALETTE.border}" />`,
    `  <text x="20" y="28" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="15" font-weight="700" fill="${PALETTE.text}">${escXml(title)} <tspan fill="${PALETTE.primary}" font-size="13">${escXml(directionText)}</tspan></text>`,
    `  <text x="20" y="48" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="11.5" fill="${PALETTE.muted}">${escXml(subtitle)}</text>`,
  ];

  for (let i = 0; i <= 4; i += 1) {
    const frac = i / 4;
    const x = padL + plotW * frac;
    const tickVal = maxVal * frac;
    lines.push(
      `  <line x1="${x.toFixed(1)}" y1="${padT - 8}" x2="${x.toFixed(1)}" y2="${height - padB}" stroke="${PALETTE.grid}" stroke-dasharray="${i === 0 ? '' : '3,3'}" />`,
    );
    lines.push(
      `  <text x="${x.toFixed(1)}" y="${height - 8}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10" fill="${PALETTE.muted}">${escXml(niceVal(tickVal, decimals))}</text>`,
    );
  }

  items.forEach((it, idx) => {
    const yCenter = padT + idx * rowH + rowH / 2;
    const yBar = yCenter - barH / 2;
    const val = Number.isFinite(it.value) ? it.value : 0;
    const barW = val > 0 ? Math.max(4, (val / maxVal) * plotW) : 0;
    const color = it.color || TARGET_COLOR[it.key] || PALETTE.primary;
    const labelSuffix = unit ? ` ${unit}` : '';
    lines.push(
      `  <text x="${padL - 10}" y="${(yCenter + 4).toFixed(1)}" text-anchor="end" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="12" font-weight="600" fill="${PALETTE.text}">${escXml(it.label)}</text>`,
    );
    lines.push(
      `  <rect x="${padL}" y="${yBar.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH}" rx="4" fill="${color}" />`,
    );
    lines.push(
      `  <text x="${(padL + barW + 8).toFixed(1)}" y="${(yCenter + 4).toFixed(1)}" font-family="ui-monospace, monospace" font-size="11.5" font-weight="600" fill="${PALETTE.text}">${escXml(niceVal(it.value, decimals) + labelSuffix)}</text>`,
    );
  });

  lines.push('</svg>');
  return `${lines.join('\n')}\n`;
}

export interface GroupedSeriesSpec {
  key: string;
  label: string;
  color: string;
  unit?: string;
  decimals?: number;
}

export interface GroupedRowSpec {
  key: string;
  label: string;
  values: number[];
}

export interface GroupedComparisonOptions {
  title: string;
  directionText: string;
  subtitle: string;
  series: GroupedSeriesSpec[];
  rows: GroupedRowSpec[];
  width?: number;
}

export function renderGroupedComparisonSvg({
  title,
  directionText,
  subtitle,
  series,
  rows,
  width = 840,
}: GroupedComparisonOptions): string {
  const padL = 225;
  const padR = 115;
  const padT = 82;
  const padB = 24;
  const barH = 14;
  const barGap = 4;
  const groupGap = 14;
  const groupH = series.length * (barH + barGap) - barGap + groupGap;
  const plotW = width - padL - padR;
  const height = padT + rows.length * groupH + padB;

  const allVals = rows.flatMap((r) => r.values.filter((v) => Number.isFinite(v)));
  const maxVal = Math.max(1e-6, ...allVals);

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escXml(`${title} ${directionText}`)}">`,
    `  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="${PALETTE.bg}" stroke="${PALETTE.border}" />`,
    `  <text x="20" y="28" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="15" font-weight="700" fill="${PALETTE.text}">${escXml(title)} <tspan fill="${PALETTE.primary}" font-size="13">${escXml(directionText)}</tspan></text>`,
    `  <text x="20" y="46" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="11.5" fill="${PALETTE.muted}">${escXml(subtitle)}</text>`,
  ];

  let legX = 20;
  for (const s of series) {
    lines.push(`  <rect x="${legX}" y="57" width="12" height="12" rx="3" fill="${s.color}" />`);
    lines.push(
      `  <text x="${legX + 17}" y="67" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="11" font-weight="600" fill="${PALETTE.text}">${escXml(s.label)}</text>`,
    );
    legX += 26 + s.label.length * 6.8 + 18;
  }

  for (let i = 0; i <= 4; i += 1) {
    const frac = i / 4;
    const x = padL + plotW * frac;
    lines.push(
      `  <line x1="${x.toFixed(1)}" y1="${padT - 6}" x2="${x.toFixed(1)}" y2="${height - padB}" stroke="${PALETTE.grid}" stroke-dasharray="${i === 0 ? '' : '3,3'}" />`,
    );
    lines.push(
      `  <text x="${x.toFixed(1)}" y="${height - 7}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10" fill="${PALETTE.muted}">${escXml(niceVal(maxVal * frac, series[0]?.decimals ?? 1))}</text>`,
    );
  }

  rows.forEach((row, rIdx) => {
    const yStart = padT + rIdx * groupH;
    const labelY = yStart + ((series.length * (barH + barGap) - barGap) / 2) + 4;
    lines.push(
      `  <text x="${padL - 10}" y="${labelY.toFixed(1)}" text-anchor="end" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="12" font-weight="600" fill="${PALETTE.text}">${escXml(row.label)}</text>`,
    );
    series.forEach((s, sIdx) => {
      const val = row.values[sIdx];
      const yBar = yStart + sIdx * (barH + barGap);
      const w = Number.isFinite(val) && val > 0 ? Math.max(4, (val / maxVal) * plotW) : 0;
      const unitSuffix = s.unit ? ` ${s.unit}` : '';
      lines.push(
        `  <rect x="${padL}" y="${yBar.toFixed(1)}" width="${w.toFixed(1)}" height="${barH}" rx="3" fill="${s.color}" />`,
      );
      lines.push(
        `  <text x="${(padL + w + 7).toFixed(1)}" y="${(yBar + 11).toFixed(1)}" font-family="ui-monospace, monospace" font-size="10.5" font-weight="600" fill="${PALETTE.text}">${escXml(niceVal(val, s.decimals ?? 1) + unitSuffix)}</text>`,
      );
    });
  });

  lines.push('</svg>');
  return `${lines.join('\n')}\n`;
}

export interface FacetedPanelSpec {
  title: string;
  unit?: string;
  decimals?: number;
  items: ChartBarItem[];
}

export interface FacetedPanelsOptions {
  title: string;
  directionText: string;
  subtitle: string;
  panels: FacetedPanelSpec[];
  width?: number;
}

export function renderFacetedPanelsSvg({
  title,
  directionText,
  subtitle,
  panels,
  width = 860,
}: FacetedPanelsOptions): string {
  const padL = 225;
  const padR = 115;
  const headerH = 66;
  const panelHeaderH = 26;
  const rowH = 25;
  const barH = 16;
  const panelGap = 20;
  const footerPad = 14;
  const plotW = width - padL - padR;

  let curY = headerH;
  const panelOffsets = panels.map((p) => {
    const startY = curY;
    curY += panelHeaderH + p.items.length * rowH + panelGap;
    return startY;
  });
  const height = curY + footerPad - panelGap;

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escXml(`${title} ${directionText}`)}">`,
    `  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="${PALETTE.bg}" stroke="${PALETTE.border}" />`,
    `  <text x="20" y="28" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="15" font-weight="700" fill="${PALETTE.text}">${escXml(title)} <tspan fill="${PALETTE.primary}" font-size="13">${escXml(directionText)}</tspan></text>`,
    `  <text x="20" y="48" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="11.5" fill="${PALETTE.muted}">${escXml(subtitle)}</text>`,
  ];

  panels.forEach((panel, pIdx) => {
    const y0 = panelOffsets[pIdx];
    const plotTop = y0 + panelHeaderH;
    const plotBottom = plotTop + panel.items.length * rowH;
    const maxVal = Math.max(1e-6, ...panel.items.map((it) => (Number.isFinite(it.value) ? it.value : 0)));

    lines.push(
      `  <text x="20" y="${y0 + 16}" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="12.5" font-weight="700" fill="${PALETTE.text}">${escXml(panel.title)}</text>`,
    );
    lines.push(
      `  <line x1="${padL}" y1="${plotTop - 2}" x2="${padL}" y2="${plotBottom}" stroke="${PALETTE.border}" />`,
    );
    lines.push(
      `  <line x1="${padL + plotW}" y1="${plotTop - 2}" x2="${padL + plotW}" y2="${plotBottom}" stroke="${PALETTE.grid}" stroke-dasharray="3,3" />`,
    );

    panel.items.forEach((it, idx) => {
      const yCenter = plotTop + idx * rowH + rowH / 2;
      const yBar = yCenter - barH / 2;
      const val = Number.isFinite(it.value) ? it.value : 0;
      const w = val > 0 ? Math.max(4, (val / maxVal) * plotW) : 0;
      const color = it.color || TARGET_COLOR[it.key] || PALETTE.primary;
      const unitSuffix = panel.unit ? ` ${panel.unit}` : '';
      lines.push(
        `  <text x="${padL - 10}" y="${(yCenter + 4).toFixed(1)}" text-anchor="end" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="11.5" font-weight="600" fill="${PALETTE.text}">${escXml(it.label)}</text>`,
      );
      lines.push(
        `  <rect x="${padL}" y="${yBar.toFixed(1)}" width="${w.toFixed(1)}" height="${barH}" rx="3.5" fill="${color}" />`,
      );
      lines.push(
        `  <text x="${(padL + w + 7).toFixed(1)}" y="${(yCenter + 4).toFixed(1)}" font-family="ui-monospace, monospace" font-size="11" font-weight="600" fill="${PALETTE.text}">${escXml(niceVal(it.value, panel.decimals) + unitSuffix)}</text>`,
      );
    });
  });

  lines.push('</svg>');
  return `${lines.join('\n')}\n`;
}
