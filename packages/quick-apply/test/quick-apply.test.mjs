import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RESUME_BY_TRACK,
  TEMPLATE_KEYS,
  buildQuickPitch,
  buildQuickSwapCoverLetter,
  templateForJob,
} from '../src/index.ts';

test('templateForJob maps sector and resumeTrack deterministically', () => {
  assert.equal(templateForJob({ sector: 'Retail', resumeTrack: 'Retail & Admin' }), 'Retail');
  assert.equal(templateForJob({ sector: 'Office Admin', resumeTrack: 'Retail & Admin' }), 'Office Admin');
  assert.equal(templateForJob({ sector: 'Tech', resumeTrack: 'IT Support' }), 'IT Support');
  assert.equal(templateForJob({ sector: 'Tech', resumeTrack: 'Tech' }), 'Tech');
});

test('all four Quick-Swap cover letters avoid em dashes and render role/company/date', () => {
  for (const key of TEMPLATE_KEYS) {
    const cl = buildQuickSwapCoverLetter(key, 'Acme Cloud Pty Ltd', 'Graduate Developer', 'Sydney NSW', '2026-12-01');
    assert.ok(!cl.includes('—'), `em dash found in ${key}`);
    assert.ok(cl.includes('1 December 2026'), `missing formatted date in ${key}`);
    assert.ok(cl.includes('Re: Application for Graduate Developer - Acme Cloud Pty Ltd'));
    assert.ok(cl.includes('Dear Acme Cloud Pty Ltd Hiring Team,'));
  }
});

test('undisclosed advertiser falls back to Dear Hiring Manager,', () => {
  const cl = buildQuickSwapCoverLetter('Retail', 'Private Advertiser', 'Retail Assistant', 'Castle Hill NSW', '2026-12-01');
  assert.ok(cl.includes('Dear Hiring Manager,'));
  assert.ok(!cl.includes('Private Advertiser'));
  assert.ok(cl.includes('your team'));
});

test('buildQuickPitch generates grounded 2-3 sentence pitch without em dashes', () => {
  const pitch = buildQuickPitch('IT Support', 'Northside Health', 'Service Desk Analyst', 'Norwest NSW');
  assert.ok(!pitch.includes('—'));
  assert.ok(pitch.includes('Service Desk Analyst'));
  assert.ok(pitch.includes('Northside Health'));
  assert.ok(pitch.includes('TFS Timeframe Systems'));
  assert.equal(RESUME_BY_TRACK['IT Support'], 'Krishna_Khong_Resume_IT_Support.pdf');
});
