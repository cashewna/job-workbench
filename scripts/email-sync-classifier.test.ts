import { describe, expect, test } from 'bun:test';
import {
  classifyEmail,
  deduplicateEvents,
  reconcileWithDatabase,
  type ExistingApplicationRow,
  type RawEmailMessage,
} from './email-sync-classifier.ts';

function msg(overrides: Partial<RawEmailMessage>): RawEmailMessage {
  return {
    source: 'gmail',
    id: 'm1',
    date: '2026-11-23',
    from: 'noreply@example.com',
    subject: 'Thank you for applying',
    body: '',
    ...overrides,
  };
}

describe('classifyEmail - noise filtering', () => {
  test('ignores job alerts, digests, AWS updates, and account registration emails', () => {
    expect(
      classifyEmail(
        msg({
          from: 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>',
          subject: 'Systems Development Engineer, Region Services at AWS',
        }),
      ),
    ).toBeNull();

    expect(
      classifyEmail(
        msg({
          from: 'SEEK Recommendations <noreply@seek.com.au>',
          subject: 'Service Desk Agent [Strong applicant] + 11 new jobs',
        }),
      ),
    ).toBeNull();

    expect(
      classifyEmail(
        msg({
          from: 'SEEK Applications <noreply@seek.com.au>',
          subject: 'Krishna, new activity in jobs you applied for',
        }),
      ),
    ).toBeNull();

    expect(
      classifyEmail(
        msg({
          from: 'AWS Marketplace <no-reply@aws.amazon.com>',
          subject: 'Product Update: Upgrade to Debian 12 (ARM) new version',
        }),
      ),
    ).toBeNull();

    expect(
      classifyEmail(
        msg({
          from: 'admin@experis.com.au',
          subject: 'Hello Krishna Khong, thank you for joining Experis Australia',
          body: 'To finish registration you will need to click the link below and create a password.',
        }),
      ),
    ).toBeNull();

    expect(
      classifyEmail(
        msg({
          from: 'UNSW Student Enquiries <student@unsw.edu.au>',
          subject: 'Program Leave Approved - to be processed',
        }),
      ),
    ).toBeNull();
  });
});

describe('classifyEmail - outcome and metadata extraction', () => {
  test('classifies SAS rejection from APAC Recruitment', () => {
    const res = classifyEmail(
      msg({
        source: 'stalwart',
        date: '2026-11-27',
        from: 'APAC Recruitment <recruit@sas.com>',
        subject: 'Thank You from SAS!',
        body: "Hi Krishna, Thanks for taking the time to apply in to the Associate Technical Support Engineer position. After careful consideration, we've decided to move forward with other applicants who more closely match our needs.",
      }),
    );
    expect(res).not.toBeNull();
    expect(res!.status).toBe('Rejected');
    expect(res!.company).toBe('SAS');
    expect(res!.role).toBe('Associate Technical Support Engineer');
  });

  test('classifies SEEK rejection for Help Desk Officer at Police Bank', () => {
    const res = classifyEmail(
      msg({
        source: 'stalwart',
        date: '2026-11-26',
        from: 'SEEK Applications <noreply@seek.com.au>',
        subject: 'Application update for Help Desk Officer at Police Bank',
        body: 'Hi Krishna, it appears your application for Help Desk Officer advertised by Police Bank is unlikely to progress further',
      }),
    );
    expect(res).not.toBeNull();
    expect(res!.status).toBe('Rejected');
    expect(res!.company).toBe('Police Bank');
    expect(res!.role).toBe('Help Desk Officer');
  });

  test('classifies HTML-wrapped UTS College rejection', () => {
    const res = classifyEmail(
      msg({
        source: 'gmail',
        date: '2025-05-14',
        from: 'UTS Careers <people-1182@mail.pageuppeople.com>',
        subject: 'Application Outcome - Casual Service Desk Analyst',
        body: '<html><body><p>Dear Krishna,</p><p>Thank you for taking the time to submit your application for the position of ITDS Service Desk Analyst Casual with UTS College.</p><p>Your application has been assessed in line with the specific requirements for this position, after careful consideration we regret to advise that you have been unsuccessful in this instance.</p></body></html>',
      }),
    );
    expect(res).not.toBeNull();
    expect(res!.status).toBe('Rejected');
    expect(res!.company).toBe('UTS College');
    expect(res!.role).toBe('ITDS Service Desk Analyst Casual');
  });

  test('classifies TAFE NSW interview invite and handles Canceled duplicate cleanly', () => {
    const invite = classifyEmail(
      msg({
        source: 'gmail',
        date: '2026-07-16',
        from: 'Clinton Debreceny <clinton.debreceny1@tafensw.edu.au>',
        subject: 'Krishna Khong | TAFE NSW Invite to Interview – Business Systems Support Helpdesk Officer - 504359',
        body: 'Thank you for your application for the position of Business Systems Support Helpdesk Officer – 504359 with TAFE NSW. The panel has reviewed your application and would like to invite you to attend an interview.',
      }),
    );
    expect(invite).not.toBeNull();
    expect(invite!.status).toBe('Interview');
    expect(invite!.company).toBe('TAFE NSW');
    expect(invite!.role).toContain('Business Systems Support Helpdesk Officer');

    const canceled = classifyEmail(
      msg({
        source: 'gmail',
        date: '2026-07-22',
        from: 'Clinton Debreceny <clinton.debreceny1@tafensw.edu.au>',
        subject: 'Canceled: Krishna Khong | TAFE NSW Invite to Interview – Business Systems Support Helpdesk Officer - 504359',
        body: 'Thank you for your application...',
      }),
    );
    expect(canceled).toBeNull();
  });

  test('classifies SEEK submission confirmation and keeps "viewed" as Applied', () => {
    const sent = classifyEmail(
      msg({
        source: 'stalwart',
        date: '2026-11-22',
        from: 'SEEK Applications <noreply@seek.com.au>',
        subject: 'Your application was successfully submitted',
        body: 'Hi Krishna, your application for Junior DevOps Engineer was successfully submitted to Cogito Group',
      }),
    );
    expect(sent).not.toBeNull();
    expect(sent!.status).toBe('Applied');
    expect(sent!.company).toBe('Cogito Group');
    expect(sent!.role).toBe('Junior DevOps Engineer');

    const viewed = classifyEmail(
      msg({
        source: 'stalwart',
        date: '2026-11-23',
        from: 'SEEK Applications <noreply@seek.com.au>',
        subject: 'JPEX Recruitment has viewed your application for IT Support Technician',
        body: 'JPEX Recruitment has viewed your application for IT Support Technician',
      }),
    );
    expect(viewed).not.toBeNull();
    expect(viewed!.status).toBe('Applied');
    expect(viewed!.company).toBe('JPEX Recruitment');
    expect(viewed!.role).toBe('IT Support Technician');
  });

  test('classifies TikTok confirmation', () => {
    const res = classifyEmail(
      msg({
        source: 'stalwart',
        date: '2026-11-23',
        from: 'TikTok <noreply@careers.tiktok.com>',
        subject: 'Thank you for applying to TikTok!',
        body: 'Hi Krishna Khong, We have received your application for the Site Reliability Engineer Intern (Technical Infrastructure) - 2027 Start (BS/MS) role within TikTok.',
      }),
    );
    expect(res).not.toBeNull();
    expect(res!.status).toBe('Applied');
    expect(res!.company).toBe('TikTok');
    expect(res!.role).toContain('Site Reliability Engineer Intern');
  });
});

describe('deduplicateEvents and reconcileWithDatabase', () => {
  test('deduplicates same email arriving in both Stalwart and Gmail', () => {
    const a = classifyEmail(
      msg({
        source: 'stalwart',
        id: 's1',
        date: '2026-11-23',
        from: 'TikTok <noreply@careers.tiktok.com>',
        subject: 'Thank you for applying to TikTok!',
        body: 'We have received your application for the Site Reliability Engineer Intern role within TikTok.',
      }),
    )!;
    const b = classifyEmail(
      msg({
        source: 'gmail',
        id: 'g1',
        date: '2026-11-23',
        from: 'TikTok <noreply@careers.tiktok.com>',
        subject: 'Thank you for applying to TikTok!',
        body: 'We have received your application for the Site Reliability Engineer Intern role within TikTok.',
      }),
    )!;

    const deduped = deduplicateEvents([a, b]);
    expect(deduped.length).toBe(1);
    expect(deduped[0]!.sources).toEqual(['stalwart', 'gmail']);
  });

  test('proposes status updates for existing rows and new applications for untracked rows without downgrades', () => {
    const dbRows: ExistingApplicationRow[] = [
      { id: 64, appliedDate: '2026-11-23', company: 'Police Bank', role: 'Help Desk Officer', status: 'Applied' },
      { id: 68, appliedDate: '2026-11-23', company: 'TikTok Australia Pty Ltd', role: 'Site Reliability Engineer Intern (Technical Infrastructure) 2027 Start', status: 'Applied' },
      { id: 69, appliedDate: '2026-11-23', company: 'SAS Institute', role: 'Requisition Title Associate Technical Support Engineer', status: 'Applied' },
      { id: 50, appliedDate: '2026-05-01', company: 'Acme Corp', role: 'IT Support', status: 'Rejected' },
    ];

    const events = deduplicateEvents([
      classifyEmail(
        msg({
          source: 'stalwart',
          date: '2026-11-26',
          from: 'SEEK Applications <noreply@seek.com.au>',
          subject: 'Application update for Help Desk Officer at Police Bank',
          body: 'your application for Help Desk Officer advertised by Police Bank is unlikely to progress further',
        }),
      )!,
      classifyEmail(
        msg({
          source: 'stalwart',
          date: '2026-11-27',
          from: 'APAC Recruitment <recruit@sas.com>',
          subject: 'Thank You from SAS!',
          body: "Thanks for taking the time to apply in to the Associate Technical Support Engineer position. After careful consideration, we've decided to move forward with other applicants.",
        }),
      )!,
      classifyEmail(
        msg({
          source: 'gmail',
          date: '2026-11-23',
          from: 'TikTok <noreply@careers.tiktok.com>',
          subject: 'Thank you for applying to TikTok!',
          body: 'We have received your application for the Site Reliability Engineer Intern role within TikTok.',
        }),
      )!,
      classifyEmail(
        msg({
          source: 'gmail',
          date: '2026-07-16',
          from: 'Clinton Debreceny <clinton.debreceny1@tafensw.edu.au>',
          subject: 'Krishna Khong | TAFE NSW Invite to Interview – Business Systems Support Helpdesk Officer - 504359',
          body: 'invite you to attend an interview',
        }),
      )!,
      // Should NOT downgrade Rejected row #50 back to Applied
      classifyEmail(
        msg({
          source: 'gmail',
          date: '2026-05-02',
          from: 'Acme Corp <jobs@acme.com>',
          subject: 'Thank you for applying to Acme Corp',
          body: 'We received your application for IT Support.',
        }),
      )!,
    ]);

    const plan = reconcileWithDatabase(events, dbRows);
    expect(plan.updates.map((u) => [u.existingId, u.fromStatus, u.toStatus])).toEqual([
      [64, 'Applied', 'Rejected'],
      [69, 'Applied', 'Rejected'],
    ]);
    expect(plan.inserts.length).toBe(1);
    expect(plan.inserts[0]!.company).toBe('TAFE NSW');
    expect(plan.inserts[0]!.status).toBe('Interview');
    expect(plan.alreadyTracked).toBe(2);
  });
});
