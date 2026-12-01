import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RESUME_BY_TRACK,
  TEMPLATE_KEYS,
  buildQuickPitch,
  buildQuickSwapCoverLetter,
  resolveResumeForTrack,
  templateForJob,
  type QuickApplyProfileInput,
} from '../src/index.ts';

test('templateForJob maps sector and resumeTrack deterministically', () => {
  assert.equal(templateForJob({ sector: 'Retail', resumeTrack: 'Retail & Admin' }), 'Retail');
  assert.equal(templateForJob({ sector: 'Office Admin', resumeTrack: 'Retail & Admin' }), 'Office Admin');
  assert.equal(templateForJob({ sector: 'Tech', resumeTrack: 'IT Support' }), 'IT Support');
  assert.equal(templateForJob({ sector: 'Tech', resumeTrack: 'Tech' }), 'Tech');
});

test('all four Quick-Swap cover letters avoid em dashes and render role/company/date', () => {
  for (const key of TEMPLATE_KEYS) {
    const cl = buildQuickSwapCoverLetter(key, 'Acme Cloud Pty Ltd', 'Graduate Developer', 'Metro City', '2026-12-01');
    assert.ok(!cl.includes('\u2014'), `em dash found in ${key}`);
    assert.ok(cl.includes('1 December 2026'), `missing formatted date in ${key}`);
    assert.ok(cl.includes('Re: Application for Graduate Developer - Acme Cloud Pty Ltd'));
    assert.ok(cl.includes('Dear Acme Cloud Pty Ltd Hiring Team,'));
    assert.ok(cl.includes('Alex Rivera'));
  }
});

test('undisclosed advertiser falls back to Dear Hiring Manager,', () => {
  const cl = buildQuickSwapCoverLetter('Retail', 'Private Advertiser', 'Retail Assistant', 'Northside', '2026-12-01');
  assert.ok(cl.includes('Dear Hiring Manager,'));
  assert.ok(!cl.includes('Private Advertiser'));
  assert.ok(cl.includes('your team'));
});

test('buildQuickPitch and custom profile overrides interpolate cleanly', () => {
  const pitch = buildQuickPitch('IT Support', 'Northside Health', 'Service Desk Analyst', 'Tech Park');
  assert.ok(!pitch.includes('\u2014'));
  assert.ok(pitch.includes('Service Desk Analyst'));
  assert.ok(pitch.includes('Northside Health'));
  assert.equal(RESUME_BY_TRACK['IT Support'], 'Resume_IT_Support.pdf');

  const customProfile: QuickApplyProfileInput = {
    candidate: { fullName: 'Taylor Kim', shortLocation: 'North Sector', email: 'taylor@example.com' },
    resumes: [{ key: 'IT Support', file: 'Custom_IT_Resume.pdf' }],
    quickApply: {
      templates: {
        'IT Support': {
          paragraphs: ['Custom para for {{role}} at {{companyPhrase}} from {{shortLocation}}.'],
          pitch: 'Custom pitch {{fullName}} for {{role}}{{locationPhrase}}.',
          signOff: 'Best regards,',
        },
      },
    },
  };
  const customCl = buildQuickSwapCoverLetter('IT Support', 'Nimbus Labs', 'Support Analyst', 'Harborfront', '2026-12-01', customProfile);
  assert.ok(customCl.includes('Taylor Kim'));
  assert.ok(customCl.includes('Custom para for Support Analyst at Nimbus Labs from North Sector.'));
  assert.ok(customCl.includes('Best regards,\nTaylor Kim'));
  const customPitch = buildQuickPitch('IT Support', 'Nimbus Labs', 'Support Analyst', 'Harborfront', customProfile);
  assert.equal(customPitch, 'Custom pitch Taylor Kim for Support Analyst in Harborfront.');
  assert.equal(resolveResumeForTrack('IT Support', customProfile), 'Custom_IT_Resume.pdf');
});
