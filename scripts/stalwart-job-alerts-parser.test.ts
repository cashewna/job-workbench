import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  extractJobLinksFromEmail,
  extractJobLinksFromEmails,
  isJobAlertEmail,
  type AlertEmailInput,
} from './stalwart-job-alerts-parser.ts';

test('isJobAlertEmail accepts real job alert senders and subjects', () => {
  assert.equal(
    isJobAlertEmail({
      from: 'SEEK Recommendations <noreply@s.seek.com.au>',
      subject: 'Level 1 Service Desk Engineer + 11 new jobs',
    }),
    true,
  );
  assert.equal(
    isJobAlertEmail({
      from: 'SEEK Job Alerts <jobmail@s.seek.com.au>',
      subject: '20 new jobs for dental admin in Sydney NSW 2000',
    }),
    true,
  );
  assert.equal(
    isJobAlertEmail({
      from: 'SEEK Reminders <noreply@s.seek.com.au>',
      subject: "Balance Recruitment is still accepting applications - don't forget to submit your application",
    }),
    true,
  );
  assert.equal(
    isJobAlertEmail({
      from: 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>',
      subject: '30+ new jobs for Junior Software Engineer in Sydney',
    }),
    true,
  );
  assert.equal(
    isJobAlertEmail({
      from: 'Indeed <alert@indeed.com>',
      subject: 'New IT Support jobs in Sydney NSW',
    }),
    true,
  );
  assert.equal(
    isJobAlertEmail({
      from: 'Workforce Australia <noreply@workforceaustralia.gov.au>',
      subject: 'Daily job alert: 5 matching vacancies',
    }),
    true,
  );
  assert.equal(
    isJobAlertEmail({
      from: 'FirstJobby <hello@firstjobby.com>',
      subject: 'New graduate software engineer roles this week',
    }),
    true,
  );
  assert.equal(
    isJobAlertEmail({
      from: 'AI Jobs Australia <digest@aijobsaustralia.com.au>',
      subject: 'Weekly AI & tech job alert',
    }),
    true,
  );
});

test('isJobAlertEmail rejects marketing, salary, application-activity, and non-job emails', () => {
  const rejected = [
    {
      from: 'SEEK <noreply@email.seek.com.au>',
      subject: 'Krishna, what could you be earning as Sales Associate?',
    },
    {
      from: 'SEEK <noreply@email.seek.com.au>',
      subject: 'Krishna, unlock a way to stand out on jobs you really want',
    },
    {
      from: 'SEEK <noreply@email.seek.com.au>',
      subject: 'Krishna, search for a higher salary',
    },
    {
      from: 'SEEK <noreply@email.seek.com.au>',
      subject: 'Krishna, compare your salary against live roles on SEEK',
    },
    {
      from: 'SEEK Profile <noreply@s.seek.com.au>',
      subject: 'Krishna, your profile is being discovered!',
    },
    {
      from: 'SEEK Applications <noreply@s.seek.com.au>',
      subject: 'Krishna, new activity in jobs you applied for',
    },
    {
      from: 'Cloudflare <em@em1.cloudflare.com>',
      subject: '[Notice] Updates to R2 pricing in 2027',
    },
    {
      from: 'Ente <team@info.ente.com>',
      subject: 'Step away from the scented candle!',
    },
    {
      from: 'AWS Marketplace <no-reply@marketplace.aws>',
      subject: 'Product Update: Upgrade to Debian 12 (ARM) new version',
    },
  ];

  for (const msg of rejected) {
    assert.equal(isJobAlertEmail(msg), false, `Expected reject for ${msg.subject}`);
  }
});

test('extractJobLinksFromEmail extracts SEEK, LinkedIn, and Workforce AU URLs and strips trailing punctuation/brackets', () => {
  const email: AlertEmailInput = {
    id: 'm1',
    date: '2026-12-11',
    from: 'SEEK Recommendations <noreply@s.seek.com.au>',
    subject: 'Level 1 Service Desk Engineer + 11 new jobs',
    body: [
      '[https://seekcdn.com/notifications/apac-mail/shared/seek-logo-white-bg.png]https://au.seek.com/?tracking=PAC-JobRecs-anz-1-logo',
      'Level 1 Service Desk Engineer [https://au.seek.com/job/96292593?token=1%7E39b48ab7&tracking=PAC-JobRecs-anz-1]',
      '[https://bx-branding-gateway.cloud.seek.com.au/1d945e9e/serpLogo]',
      'Another role (https://www.seek.com.au/job/96294555?tracking=abc).',
      'Duplicate SEEK ID https://au.seek.com/job/96292593?token=different',
      'LinkedIn https://www.linkedin.com/jobs/view/graduate-software-engineer-4483410641/?trk=eml',
      'Workforce AU https://www.workforceaustralia.gov.au/individuals/jobs/details/2355399627?source=alert,',
    ].join('\n'),
  };

  const links = extractJobLinksFromEmail(email);
  assert.deepEqual(
    links.map((l) => ({
      portal: l.portal,
      externalId: l.externalId,
      canonicalUrl: l.canonicalUrl,
    })),
    [
      {
        portal: 'SEEK',
        externalId: '96292593',
        canonicalUrl: 'https://www.seek.com.au/job/96292593',
      },
      {
        portal: 'SEEK',
        externalId: '96294555',
        canonicalUrl: 'https://www.seek.com.au/job/96294555',
      },
      {
        portal: 'LinkedIn',
        externalId: '4483410641',
        canonicalUrl: 'https://www.linkedin.com/jobs/view/graduate-software-engineer-4483410641/',
      },
      {
        portal: 'Workforce AU',
        externalId: '2355399627',
        canonicalUrl: 'https://www.workforceaustralia.gov.au/individuals/jobs/details/2355399627',
      },
    ],
  );
});

test('extractJobLinksFromEmails deduplicates across multiple alert emails', () => {
  const emails: AlertEmailInput[] = [
    {
      id: 'e1',
      date: '2026-12-10',
      from: 'SEEK Recommendations <noreply@s.seek.com.au>',
      subject: 'Service Desk Engineer + 11 new jobs',
      body: 'https://au.seek.com/job/96292593?token=1',
    },
    {
      id: 'e2',
      date: '2026-12-11',
      from: 'SEEK Job Alerts <jobmail@s.seek.com.au>',
      subject: '20 new jobs for IT support in Sydney',
      body: 'https://www.seek.com.au/job/96292593?savedSearchID=x https://au.seek.com/job/96355728?savedSearchID=x',
    },
  ];

  const links = extractJobLinksFromEmails(emails);
  assert.equal(links.length, 2);
  assert.equal(links[0]!.externalId, '96292593');
  assert.equal(links[1]!.externalId, '96355728');
});
