import { describe, expect, test } from 'bun:test';
import {
  buildSankeyLayout,
  classifyOutcome,
  computeFunnelMetrics,
  matchesSankeyFilter,
  type ApplicationAnalyticsRow,
} from './analytics.ts';

function row(
  overrides: Partial<ApplicationAnalyticsRow> & { num: number; status: string },
): ApplicationAnalyticsRow {
  return {
    date: '2026-11-23',
    company: `Company ${overrides.num}`,
    role: `Role ${overrides.num}`,
    hasEvidence: false,
    ...overrides,
  };
}

describe('classifyOutcome', () => {
  test('maps standard pipeline statuses to canonical outcome buckets', () => {
    expect(classifyOutcome('Applied')).toBe('no_reply');
    expect(classifyOutcome('Pending')).toBe('no_reply');
    expect(classifyOutcome('No reply')).toBe('no_reply');
    expect(classifyOutcome('Rejected')).toBe('rejected');
    expect(classifyOutcome('Rejected without interview')).toBe('rejected');
    expect(classifyOutcome('Unsuccessful')).toBe('rejected');
    expect(classifyOutcome('Declined')).toBe('rejected');
    expect(classifyOutcome('Screening')).toBe('screening');
    expect(classifyOutcome('Phone Screen')).toBe('screening');
    expect(classifyOutcome('OA')).toBe('screening');
    expect(classifyOutcome('Interview')).toBe('interview');
    expect(classifyOutcome('Onsite')).toBe('interview');
    expect(classifyOutcome('Final Round')).toBe('interview');
    expect(classifyOutcome('Offer')).toBe('offer');
    expect(classifyOutcome('Accepted')).toBe('offer');
    expect(classifyOutcome('Withdrawn')).toBe('withdrawn');
    expect(classifyOutcome('Evaluated')).toBe('evaluated');
    expect(classifyOutcome('Reviewed')).toBe('evaluated');
  });
});

describe('computeFunnelMetrics', () => {
  test('matches 126 sent = 104 no reply + 22 rejected worked example', () => {
    const rows: ApplicationAnalyticsRow[] = [
      ...Array.from({ length: 104 }, (_, i) => row({ num: i + 1, status: 'Applied' })),
      ...Array.from({ length: 22 }, (_, i) => row({ num: 105 + i, status: 'Rejected' })),
    ];

    const metrics = computeFunnelMetrics(rows);
    expect(metrics.totalLogged).toBe(126);
    expect(metrics.sent).toBe(126);
    expect(metrics.evaluated).toBe(0);
    expect(metrics.counts.no_reply).toBe(104);
    expect(metrics.counts.rejected).toBe(22);
    expect(metrics.responseRatePct).toBe(17.5);
  });

  test('separates evaluated backlog, aggregates outcomes, and builds chronological monthly series', () => {
    const rows: ApplicationAnalyticsRow[] = [
      row({ num: 1, date: '2026-10-02', status: 'Evaluated' }),
      row({ num: 2, date: '2026-10-15', status: 'Applied', hasEvidence: true }),
      row({ num: 3, date: '2026-11-03', status: 'Screening' }),
      row({ num: 4, date: '2026-11-05', status: 'Interview', hasEvidence: true }),
      row({ num: 5, date: '2026-11-10', status: 'Offer' }),
      row({ num: 6, date: '2026-11-12', status: 'Rejected' }),
    ];

    const metrics = computeFunnelMetrics(rows);
    expect(metrics.totalLogged).toBe(6);
    expect(metrics.evaluated).toBe(1);
    expect(metrics.sent).toBe(5);
    expect(metrics.withEvidence).toBe(2);
    expect(metrics.counts.no_reply).toBe(1);
    expect(metrics.counts.screening).toBe(1);
    expect(metrics.counts.interview).toBe(1);
    expect(metrics.counts.offer).toBe(1);
    expect(metrics.counts.rejected).toBe(1);
    // 4 responses (screening + interview + offer + rejected) out of 5 sent = 80.0%
    expect(metrics.responseRatePct).toBe(80.0);

    expect(metrics.monthlySeries).toEqual([
      { month: '2026-10', sent: 1, pending: 1, progressed: 0, rejected: 0, evaluated: 1 },
      { month: '2026-11', sent: 4, pending: 0, progressed: 3, rejected: 1, evaluated: 0 },
    ]);
  });
});

describe('buildSankeyLayout', () => {
  test('builds proportional non-overlapping ribbons summing to sent height', () => {
    const rows: ApplicationAnalyticsRow[] = [
      ...Array.from({ length: 104 }, (_, i) => row({ num: i + 1, status: 'Applied' })),
      ...Array.from({ length: 22 }, (_, i) => row({ num: 105 + i, status: 'Rejected' })),
    ];
    const metrics = computeFunnelMetrics(rows);
    const layout = buildSankeyLayout(metrics, { width: 640, height: 240, includeEvaluated: false });

    expect(layout.total).toBe(126);
    expect(layout.nodes.length).toBe(2);
    expect(layout.nodes[0]?.bucket).toBe('no_reply');
    expect(layout.nodes[0]?.label).toBe('No reply: 104');
    expect(layout.nodes[1]?.bucket).toBe('rejected');
    expect(layout.nodes[1]?.label).toBe('Rejected without interview: 22');
    expect(layout.nodes[0]!.y + layout.nodes[0]!.height).toBeLessThan(layout.nodes[1]!.y);
    expect(layout.ribbons.length).toBe(2);
    expect(layout.nodes.some((n) => n.id === 'interviewed')).toBe(false);
  });

  test('branches Rejected after interview out of intermediate Interviewed node in 3-stage Sankey', () => {
    expect(classifyOutcome('Rejected after interview')).toBe('rejected_after_interview');
    expect(classifyOutcome('Unsuccessful after final round')).toBe('rejected_after_interview');

    const rows: ApplicationAnalyticsRow[] = [
      row({ num: 1, date: '2026-07-03', status: 'Rejected after interview' }),
      row({ num: 2, date: '2026-07-05', status: 'Rejected' }),
      row({ num: 3, date: '2026-07-06', status: 'Applied' }),
    ];

    const metrics = computeFunnelMetrics(rows);
    expect(metrics.counts.rejected_after_interview).toBe(1);
    expect(metrics.counts.rejected).toBe(1);
    expect(metrics.counts.no_reply).toBe(1);
    expect(metrics.responseRatePct).toBe(66.7);

    const layout = buildSankeyLayout(metrics, { width: 720, height: 260, includeEvaluated: false });
    const interviewedNode = layout.nodes.find((n) => n.id === 'interviewed');
    const rejAfterNode = layout.nodes.find((n) => n.bucket === 'rejected_after_interview');

    expect(interviewedNode).toBeDefined();
    expect(interviewedNode!.label).toBe('Interviewed: 1');
    expect(interviewedNode!.stage).toBe(1);
    expect(interviewedNode!.filterKey).toBe('interviewed_all');
    expect(interviewedNode!.labelAnchor).toBe('above');
    expect(interviewedNode!.x).toBeGreaterThan(layout.leftX);

    expect(rejAfterNode).toBeDefined();
    expect(rejAfterNode!.label).toBe('Rejected after interview: 1');
    expect(rejAfterNode!.stage).toBe(2);
    expect(rejAfterNode!.filterKey).toBe('rejected_after_interview');
    expect(rejAfterNode!.labelAnchor).toBe('right');
    expect(rejAfterNode!.x).toBeGreaterThan(interviewedNode!.x);

    const toInterviewedRibbon = layout.ribbons.find((r) => r.filterKey === 'interviewed_all');
    const toRejAfterRibbon = layout.ribbons.find((r) => r.filterKey === 'rejected_after_interview');
    expect(toInterviewedRibbon).toBeDefined();
    expect(toInterviewedRibbon!.path.startsWith(`M ${(layout.leftX + layout.leftWidth).toFixed(1)} `)).toBe(true);
    expect(toRejAfterRibbon).toBeDefined();
    expect(
      toRejAfterRibbon!.path.startsWith(
        `M ${(interviewedNode!.x + interviewedNode!.width).toFixed(1)} `,
      ),
    ).toBe(true);
  });

  test('fans out Interviewed into In progress, Offer, and Rejected after interview and filters cleanly', () => {
    const rows: ApplicationAnalyticsRow[] = [
      ...Array.from({ length: 10 }, (_, i) => row({ num: i + 1, status: 'Applied' })),
      row({ num: 11, status: 'Interview' }),
      row({ num: 12, status: 'Interview' }),
      row({ num: 13, status: 'Offer' }),
      row({ num: 14, status: 'Rejected after interview' }),
    ];

    const metrics = computeFunnelMetrics(rows);
    const layout = buildSankeyLayout(metrics, { width: 720, height: 260, includeEvaluated: false });

    const interviewedNode = layout.nodes.find((n) => n.id === 'interviewed')!;
    expect(interviewedNode.label).toBe('Interviewed: 4');

    const stage2Nodes = layout.nodes.filter((n) => n.stage === 2);
    expect(stage2Nodes.map((n) => n.label)).toEqual([
      'In progress: 2',
      'Offer: 1',
      'Rejected after interview: 1',
    ]);
    expect(stage2Nodes[0]!.y + stage2Nodes[0]!.height).toBeLessThan(stage2Nodes[1]!.y);
    expect(stage2Nodes[1]!.y + stage2Nodes[1]!.height).toBeLessThan(stage2Nodes[2]!.y);

    expect(matchesSankeyFilter('interview', 'interviewed_all')).toBe(true);
    expect(matchesSankeyFilter('offer', 'interviewed_all')).toBe(true);
    expect(matchesSankeyFilter('rejected_after_interview', 'interviewed_all')).toBe(true);
    expect(matchesSankeyFilter('rejected', 'interviewed_all')).toBe(false);
    expect(matchesSankeyFilter('no_reply', 'interviewed_all')).toBe(false);
    expect(matchesSankeyFilter('rejected_after_interview', 'rejected_after_interview')).toBe(true);
  });
});
