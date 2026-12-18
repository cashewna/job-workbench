import assert from 'node:assert/strict';
import test from 'node:test';
import {
  WorkbenchApiClient,
  WorkbenchApiError,
  resolveApiBaseUrl,
  type FetchLike,
} from '../src/index.ts';

interface RecordedCall {
  url: string;
  init?: RequestInit;
}

test('resolveApiBaseUrl prioritizes ?api= query param, global override, vite env, and default', () => {
  assert.equal(resolveApiBaseUrl({ search: '?api=http://127.0.0.1:4999/' }), 'http://127.0.0.1:4999');
  assert.equal(resolveApiBaseUrl({ globalBase: 'http://127.0.0.1:4888/' }), 'http://127.0.0.1:4888');
  assert.equal(resolveApiBaseUrl({ envBase: 'http://127.0.0.1:4777/' }), 'http://127.0.0.1:4777');
  assert.equal(resolveApiBaseUrl({ origin: 'https://job.internal.khong.dev' }), 'https://job.internal.khong.dev');
  assert.equal(resolveApiBaseUrl({ origin: 'http://127.0.0.1:4325' }), 'http://127.0.0.1:4325');
  assert.equal(resolveApiBaseUrl({ origin: 'http://localhost:5174' }), 'http://127.0.0.1:4325');
  assert.equal(
    resolveApiBaseUrl({ search: '?api=http://127.0.0.1:4999/', origin: 'https://job.internal.khong.dev' }),
    'http://127.0.0.1:4999',
  );
  assert.equal(resolveApiBaseUrl({}), 'http://127.0.0.1:4325');
});

test('listJobs serializes non-empty filter query params cleanly', async () => {
  const calls: RecordedCall[] = [];
  const fakeFetch: FetchLike = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify({
        generatedAt: '2026-12-01T00:00:00Z',
        counts: { total: 0, tech: 0, office: 0, retail: 0, fresh: 0, hills: 0, metroCbd: 0, todo: 0, saved: 0, skipped: 0, urgent: 0 },
        jobs: [],
        monthApplied: 0,
        resumes: [],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const client = new WorkbenchApiClient('http://127.0.0.1:4325/', fakeFetch);
  await client.listJobs({
    sector: 'Tech',
    hills: true,
    metroCbd: false,
    fresh: true,
    triage: 'Todo',
    search: 'Sydney dev',
    sort: 'fit',
    limit: 50,
    offset: 100,
  });

  assert.equal(calls.length, 1);
  const parsed = new URL(calls[0].url);
  assert.equal(parsed.pathname, '/api/jobs');
  assert.equal(parsed.searchParams.get('sector'), 'Tech');
  assert.equal(parsed.searchParams.get('hills'), 'true');
  assert.equal(parsed.searchParams.get('metroCbd'), null);
  assert.equal(parsed.searchParams.get('fresh'), 'true');
  assert.equal(parsed.searchParams.get('triage'), 'Todo');
  assert.equal(parsed.searchParams.get('search'), 'Sydney dev');
  assert.equal(parsed.searchParams.get('sort'), 'fit');
  assert.equal(parsed.searchParams.get('limit'), '50');
  assert.equal(parsed.searchParams.get('offset'), '100');
});

test('409 DUPLICATE_JOB throws typed WorkbenchApiError with existingJobId', async () => {
  const fakeFetch: FetchLike = async () =>
    new Response(
      JSON.stringify({ error: 'Duplicate SEEK ID', code: 'DUPLICATE_JOB', existingJobId: 'seek-123' }),
      { status: 409, headers: { 'content-type': 'application/json' } },
    );

  const client = new WorkbenchApiClient('http://127.0.0.1:4325', fakeFetch);
  await assert.rejects(
    () => client.addJob({ url: 'https://www.seek.com.au/job/123', company: 'Acme', role: 'Dev' }),
    (err: unknown) => {
      assert.ok(err instanceof WorkbenchApiError);
      assert.equal(err.status, 409);
      assert.equal(err.code, 'DUPLICATE_JOB');
      assert.equal(err.existingJobId, 'seek-123');
      return true;
    },
  );
});

test('URL builder helpers encode path segments safely', () => {
  const client = new WorkbenchApiClient('http://127.0.0.1:4325/');
  assert.equal(
    client.evidenceUrl(7, 'receipt 1.png'),
    'http://127.0.0.1:4325/api/applications/7/evidence/receipt%201.png',
  );
  assert.equal(
    client.effortPdfUrl('job-search-effort-2026-12.pdf'),
    'http://127.0.0.1:4325/api/effort-pdf/job-search-effort-2026-12.pdf',
  );
  assert.equal(
    client.resumeUrl('Resume_Tech.pdf'),
    'http://127.0.0.1:4325/api/resumes/Resume_Tech.pdf',
  );
  assert.equal(client.trackerMdUrl(), 'http://127.0.0.1:4325/api/export/tracker.md');
  assert.equal(client.jobsCsvUrl(), 'http://127.0.0.1:4325/api/export/jobs.csv');
});

test('getProfile and updateProfileSettings hit /api/profile endpoints', async () => {
  const calls: RecordedCall[] = [];
  const fakeFetch: FetchLike = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify({
        profileId: 'example',
        candidate: {
          fullName: 'Alex Rivera',
          firstName: 'Alex',
          lastName: 'Rivera',
          email: 'alex@example.com',
          phone: '555-0148',
          location: 'Metro City',
          shortLocation: 'Metro City',
          portfolioUrl: 'https://example.com',
          github: 'https://github.com/example',
          visaStatus: 'Authorized',
        },
        locationLabels: { defaultLocation: 'Metro City', homeLabel: 'Local Zone', metroLabel: 'Direct Transit' },
        resumes: [],
        reportPreset: {
          name: 'generic',
          documentTitlePrefix: 'Job Search Activity Log',
          heading: 'Job Search Activity & Evidence Report',
          footerLabel: 'Job Search Activity Evidence',
          maxBytes: 3145728,
          localeRegion: 'US',
        },
        portal: { defaultPortal: 'SEEK', seekSiteKey: 'AU-Main', seekWhere: 'All Sydney NSW' },
        quickApply: { templates: {} },
        overrides: { updatedAt: null },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const client = new WorkbenchApiClient('http://127.0.0.1:4325', fakeFetch);
  const p = await client.getProfile();
  assert.equal(p.profileId, 'example');
  await client.updateProfileSettings({ homeLabel: 'North Sector', candidateName: 'Sam Lee' });
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[1].url).pathname, '/api/profile/settings');
  assert.equal(calls[1].init?.method, 'PUT');
});
