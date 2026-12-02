import { describe, expect, test } from 'bun:test';
import {
  buildSankeyLayout,
  classifyOutcome,
  computeFunnelMetrics,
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
  });

  test('separates Rejected after interview from Rejected without interview in metrics and Sankey', () => {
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

    const layout = buildSankeyLayout(metrics, { width: 640, height: 240, includeEvaluated: false });
    expect(layout.nodes.map((n) => n.label)).toEqual([
      'No reply: 1',
      'Rejected after interview: 1',
      'Rejected without interview: 1',
    ]);
  });
});
