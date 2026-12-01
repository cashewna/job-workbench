export type QuickSwapTemplateKey = 'Tech' | 'IT Support' | 'Office Admin' | 'Retail';

export const TEMPLATE_KEYS: readonly QuickSwapTemplateKey[] = [
  'Tech',
  'IT Support',
  'Office Admin',
  'Retail',
];

export const RESUME_BY_TRACK: Record<string, string> = {
  Tech: 'Krishna_Khong_Resume_Tech.pdf',
  'IT Support': 'Krishna_Khong_Resume_IT_Support.pdf',
  'Retail & Admin': 'Krishna_Khong_Resume_Retail_Admin.pdf',
};

export const CANDIDATE_DEFAULTS = {
  fullName: 'Krishna Khong',
  firstName: 'Krishna',
  lastName: 'Khong',
  email: 'krishna@khong.dev',
  phone: '0403 358 628',
  location: 'Rouse Hill, Sydney, Australia',
  shortLocation: 'Rouse Hill, Sydney NSW',
  portfolioUrl: 'https://portfolio.khong.dev',
  github: 'https://github.com/cashewna',
  visaStatus: 'Australian citizen - no sponsorship or visa required',
} as const;

export function templateForJob(job: { sector?: string; resumeTrack?: string }): QuickSwapTemplateKey {
  if (job.sector === 'Retail') return 'Retail';
  if (job.sector === 'Office Admin') return 'Office Admin';
  if (job.resumeTrack === 'IT Support') return 'IT Support';
  return 'Tech';
}

function cleanSalutation(company: string): { isGeneric: boolean; salutation: string } {
  const c = String(company || '').trim();
  if (!c || /undisclosed|private advertiser|not specified/i.test(c)) {
    return { isGeneric: true, salutation: 'Dear Hiring Manager,' };
  }
  return { isGeneric: false, salutation: `Dear ${c} Hiring Team,` };
}

function formatDisplayDate(iso?: string): string {
  if (!iso) {
    const now = new Date();
    return now.toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
  }
  const dt = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function buildQuickSwapCoverLetter(
  templateKey: QuickSwapTemplateKey,
  company: string,
  role: string,
  location: string,
  todayIso?: string,
): string {
  const { isGeneric, salutation } = cleanSalutation(company);
  const coPhrase = isGeneric ? 'your team' : company;
  const subjCo = isGeneric ? '' : ` - ${company}`;
  const locNote = location ? ` (${location})` : '';
  const dateStr = formatDisplayDate(todayIso);

  const header = [
    CANDIDATE_DEFAULTS.fullName,
    `${CANDIDATE_DEFAULTS.shortLocation} · ${CANDIDATE_DEFAULTS.phone} · ${CANDIDATE_DEFAULTS.email} · ${CANDIDATE_DEFAULTS.portfolioUrl}`,
    '',
    dateStr,
    '',
    `Re: Application for ${role}${subjCo}`,
    '',
    salutation,
  ].join('\n');

  if (templateKey === 'Retail') {
    return `${header}\n\n` +
      `I'm writing to apply for the ${role}${locNote} position at ${coPhrase}. As an Australian citizen based in Rouse Hill with over 5 years of customer-facing retail sales and operations experience, I enjoy helping customers find the right product while keeping daily store operations organised and reliable.\n\n` +
      'During 5 years as a Sales Associate at Shahi Investments Pty Ltd (2020-2025), I guided customers through product options by listening to their needs, processed transactions accurately, handled enquiries and returns calmly from start to finish, replenished stock, and trained new staff on store procedures. Earlier, as Service Crew at Each-A-Cup, I maintained speed and accuracy across orders and payments during peak trading periods.\n\n' +
      'Alongside my retail background, I worked as a Junior Software Developer at TFS Timeframe Systems (2023) helping non-technical clients troubleshoot issues in plain language, while completing a Bachelor of Computer Science at UNSW (2023-2026). That combination makes me dependable on the floor, confident with point-of-sale and store systems, and calm under pressure.\n\n' +
      `Thank you for considering my application. I'd welcome the opportunity to contribute to ${coPhrase} and am happy to discuss my availability.\n\n` +
      `Yours sincerely,\n${CANDIDATE_DEFAULTS.fullName}`;
  }

  if (templateKey === 'Office Admin') {
    return `${header}\n\n` +
      `I'm writing to express my interest in the ${role}${locNote} opportunity with ${coPhrase}. I'm an Australian citizen based in Rouse Hill completing a Bachelor of Computer Science at UNSW (2023-2026), bringing over 5 years of customer-facing experience alongside commercial client-support and documentation skills.\n\n` +
      'At TFS Timeframe Systems (2023), I worked directly with clients to triage enquiries, reproduce technical issues across Windows, macOS, and Linux, and write clear step-by-step resolution notes for non-technical users. Across 5 years at Shahi Investments Pty Ltd (2020-2025), I managed day-to-day customer enquiries, complaints, and returns end-to-end, supported inventory and stock records, and trained new staff on standard procedures.\n\n' +
      `Through my university and software work, I've built strong habits in structured record-keeping, data accuracy, SQL, and juggling competing priorities without losing track of detail. I'd bring a calm, organised front-desk and administrative presence to ${coPhrase}.\n\n` +
      'Thank you for your time and consideration. I look forward to the opportunity to speak further about how I can support your team.\n\n' +
      `Yours sincerely,\n${CANDIDATE_DEFAULTS.fullName}`;
  }

  if (templateKey === 'IT Support') {
    return `${header}\n\n` +
      `I'm writing to apply for the ${role}${locNote} role with ${coPhrase}. As a final-year UNSW Computer Science student (2023-2026) and Australian citizen living in Rouse Hill, I combine hands-on technical troubleshooting experience with over 5 years of customer-facing service.\n\n` +
      'In my Junior Software Developer role at TFS Timeframe Systems (2023), I worked directly with clients to reproduce and isolate defects across Windows, macOS, and Linux, separating application bugs from operating system and hardware configuration issues and documenting clear resolutions in plain language. Across 5 years at Shahi Investments Pty Ltd (2020-2025), I honed calm escalation handling and trained new staff on daily procedures.\n\n' +
      'Outside work, I built Relay Desk (ticket-queue), an IT service-desk application in TypeScript and PostgreSQL modelling a 5-state ticket workflow, SLA tracking, and an append-only audit log. I also operate a self-hosted NixOS and Kubernetes (k3s) platform with VictoriaMetrics/Grafana monitoring, DNS/TLS ingress, and Stalwart mail.\n\n' +
      `I'd welcome the chance to bring reliable root-cause triage and clear user communication to ${coPhrase}.\n\n` +
      `Yours faithfully,\n${CANDIDATE_DEFAULTS.fullName}`;
  }

  return `${header}\n\n` +
    `I'm writing to apply for the ${role}${locNote} position at ${coPhrase}. I'm a final-year Bachelor of Computer Science student at UNSW (2023-2026) and an Australian citizen based in Rouse Hill, building tested backend and systems software alongside self-hosted Kubernetes and Linux infrastructure.\n\n` +
    'My recent engineering projects (github.com/cashewna · portfolio.khong.dev) focus on explicit state, real databases, and automated verification: Relay Desk (a strict TypeScript, Fastify, and PostgreSQL service-desk app verified by 30 PostgreSQL tests and Docker Compose CI), EPI Trainer (a React 19 and Spring Boot / Java 21 judge verified across 96 Vitest and 33 JUnit 5 tests), netregister (a Rust and SQLite ARP/TCP network asset register), and ai-eval-checker (a zero-dependency offline evaluation harness tested against 52 labelled tickets). I also run these live demos on an Oracle Cloud NixOS k3s cluster managed via OpenTofu, Argo CD, OpenBao, and VictoriaMetrics/Grafana.\n\n' +
    'Professionally, I worked as a Junior Software Developer at TFS Timeframe Systems (2023) diagnosing defects across Windows, macOS, and Linux and explaining fixes clearly to clients, backed by 5 years of customer operations at Shahi Investments Pty Ltd.\n\n' +
    `Thank you for considering my application. I look forward to the opportunity to contribute to ${coPhrase}.\n\n` +
    `Yours faithfully,\n${CANDIDATE_DEFAULTS.fullName}`;
}

export function buildQuickPitch(
  templateKey: QuickSwapTemplateKey,
  company: string,
  role: string,
  location: string,
): string {
  const { isGeneric } = cleanSalutation(company);
  const coPhrase = isGeneric ? 'your team' : company;
  const locPhrase = location ? ` in ${location}` : '';

  if (templateKey === 'Retail') {
    return `I'm an Australian citizen based in Rouse Hill with 5 years of customer-facing sales and store operations experience at Shahi Investments Pty Ltd, plus client-facing support at TFS Timeframe Systems. I'd bring calm floor service, accurate POS handling, and reliable stock/team support to the ${role} role${locPhrase} at ${coPhrase}.`;
  }
  if (templateKey === 'Office Admin') {
    return `I'm a UNSW Computer Science student in Rouse Hill (Australian citizen) with 5 years of customer operations at Shahi Investments Pty Ltd and commercial client documentation experience at TFS Timeframe Systems. I'd love to bring organised record-keeping, SQL/data accuracy, and clear communication to ${role} at ${coPhrase}.`;
  }
  if (templateKey === 'IT Support') {
    return `I'm applying for the ${role} role${locPhrase} at ${coPhrase}. I combine commercial defect triage across Windows, macOS, and Linux at TFS Timeframe Systems (2023) with 5 years of customer service at Shahi Investments and self-hosted NixOS/Kubernetes infrastructure plus Relay Desk (PostgreSQL/TypeScript ticketing).`;
  }
  return `I'm a final-year UNSW Computer Science student (Australian citizen in Rouse Hill) applying for ${role}${locPhrase} at ${coPhrase}. I bring commercial software debugging experience from TFS Timeframe Systems alongside tested full-stack projects in TypeScript/PostgreSQL (Relay Desk), React 19/Spring Boot (EPI Trainer), Rust/SQLite (netregister), and NixOS k3s ops.`;
}
