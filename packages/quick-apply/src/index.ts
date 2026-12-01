export type QuickSwapTemplateKey = 'Tech' | 'IT Support' | 'Office Admin' | 'Retail';

export const TEMPLATE_KEYS: readonly QuickSwapTemplateKey[] = [
  'Tech',
  'IT Support',
  'Office Admin',
  'Retail',
];

export const RESUME_BY_TRACK: Record<string, string> = {
  Tech: 'Resume_Tech.pdf',
  'IT Support': 'Resume_IT_Support.pdf',
  'Retail & Admin': 'Resume_Retail_Admin.pdf',
};

export interface QuickApplyTemplateContent {
  paragraphs: readonly string[];
  pitch: string;
  signOff: string;
}

export interface QuickApplyProfileInput {
  candidate?: {
    fullName?: string;
    email?: string;
    phone?: string;
    location?: string;
    shortLocation?: string;
    portfolioUrl?: string;
  };
  resumes?: ReadonlyArray<{ key: string; file: string }>;
  quickApply?: {
    templates?: Record<string, QuickApplyTemplateContent>;
  };
}

export const EXAMPLE_CANDIDATE_DEFAULTS = {
  fullName: 'Alex Rivera',
  firstName: 'Alex',
  lastName: 'Rivera',
  email: 'alex@example.com',
  phone: '555-0148',
  location: 'Metro City, Example State',
  shortLocation: 'Metro City',
  portfolioUrl: 'https://example.com/portfolio',
  github: 'https://github.com/example-candidate',
  visaStatus: 'Authorized to work without sponsorship',
} as const;

const DEFAULT_TEMPLATES: Record<QuickSwapTemplateKey, QuickApplyTemplateContent> = {
  Tech: {
    paragraphs: [
      "I'm writing to apply for the {{role}}{{locationNote}} position at {{companyPhrase}}. As a software engineer based in {{shortLocation}}, I focus on building reliable backend APIs, explicit state machines, and well-tested database-backed applications.",
      'My recent engineering projects emphasize automated verification across full-stack TypeScript, Java, and Rust services alongside containerised Linux deployments and clear technical documentation.',
      'Thank you for considering my application. I welcome the opportunity to discuss how I can contribute to {{companyPhrase}}.',
    ],
    pitch:
      "I'm applying for {{role}}{{locationPhrase}} at {{companyPhrase}}, bringing backend and full-stack software engineering experience across TypeScript, Java, Rust, SQL databases, and Linux deployments.",
    signOff: 'Yours faithfully,',
  },
  'IT Support': {
    paragraphs: [
      "I'm writing to apply for the {{role}}{{locationNote}} role with {{companyPhrase}}. Based in {{shortLocation}}, I combine methodical root-cause technical troubleshooting with patient customer-facing communication.",
      'I have hands-on experience reproducing defects across Windows, macOS, and Linux environments, managing service-desk ticket queues with clear SLA tracking, and documenting step-by-step fixes for non-technical users.',
      "I'd welcome the chance to bring reliable incident triage and clear user support to {{companyPhrase}}.",
    ],
    pitch:
      "I'm applying for the {{role}} role{{locationPhrase}} at {{companyPhrase}}, combining cross-OS technical troubleshooting across Windows, macOS, and Linux with structured service-desk communication.",
    signOff: 'Yours faithfully,',
  },
  'Office Admin': {
    paragraphs: [
      "I'm writing to express my interest in the {{role}}{{locationNote}} opportunity with {{companyPhrase}}. Based in {{shortLocation}}, I bring strong habits in structured record-keeping, customer enquiry resolution, and accurate documentation.",
      'Across previous customer operations and coordination roles, I have managed day-to-day enquiries end-to-end, maintained inventory and database records, and supported teammates with clear standard procedures.',
      'Thank you for your time and consideration. I look forward to speaking further about how I can support {{companyPhrase}}.',
    ],
    pitch:
      "I'm based in {{shortLocation}} with strong experience in structured record-keeping, customer enquiry handling, and team coordination, and would love to support {{role}} at {{companyPhrase}}.",
    signOff: 'Yours sincerely,',
  },
  Retail: {
    paragraphs: [
      "I'm writing to apply for the {{role}}{{locationNote}} position at {{companyPhrase}}. Based in {{shortLocation}}, I enjoy helping customers find the right product while keeping daily store operations organised and reliable.",
      'Through prior customer-facing retail and service roles, I handled POS transactions accurately during busy periods, resolved enquiries and returns calmly, and kept stock presentation up to standard.',
      "Thank you for considering my application. I'd welcome the opportunity to contribute to {{companyPhrase}} and discuss my availability.",
    ],
    pitch:
      "I'm based in {{shortLocation}} with customer-facing retail sales and operations experience, bringing calm floor service, accurate POS handling, and dependable stock support to {{role}}{{locationPhrase}} at {{companyPhrase}}.",
    signOff: 'Yours sincerely,',
  },
};

export function templateForJob(job: { sector?: string; resumeTrack?: string }): QuickSwapTemplateKey {
  if (job.sector === 'Retail') return 'Retail';
  if (job.sector === 'Office Admin') return 'Office Admin';
  if (job.resumeTrack === 'IT Support') return 'IT Support';
  return 'Tech';
}

export function resolveResumeForTrack(track: string, profile?: QuickApplyProfileInput | null): string {
  const fromProfile = profile?.resumes?.find((r) => r.key === track)?.file;
  if (fromProfile) return fromProfile;
  return RESUME_BY_TRACK[track] ?? RESUME_BY_TRACK.Tech;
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

function interpolateTemplate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? '');
}

export function buildQuickSwapCoverLetter(
  templateKey: QuickSwapTemplateKey,
  company: string,
  role: string,
  location: string,
  todayIso?: string,
  profile?: QuickApplyProfileInput | null,
): string {
  const { isGeneric, salutation } = cleanSalutation(company);
  const coPhrase = isGeneric ? 'your team' : company;
  const subjCo = isGeneric ? '' : ` - ${company}`;
  const locNote = location ? ` (${location})` : '';
  const locPhrase = location ? ` in ${location}` : '';
  const dateStr = formatDisplayDate(todayIso);

  const cand = {
    fullName: profile?.candidate?.fullName?.trim() || EXAMPLE_CANDIDATE_DEFAULTS.fullName,
    shortLocation: profile?.candidate?.shortLocation?.trim() || EXAMPLE_CANDIDATE_DEFAULTS.shortLocation,
    phone: profile?.candidate?.phone?.trim() || EXAMPLE_CANDIDATE_DEFAULTS.phone,
    email: profile?.candidate?.email?.trim() || EXAMPLE_CANDIDATE_DEFAULTS.email,
    portfolioUrl: profile?.candidate?.portfolioUrl?.trim() || EXAMPLE_CANDIDATE_DEFAULTS.portfolioUrl,
  };

  const contactLine = [cand.shortLocation, cand.phone, cand.email, cand.portfolioUrl]
    .filter(Boolean)
    .join(' · ');

  const header = [
    cand.fullName,
    contactLine,
    '',
    dateStr,
    '',
    `Re: Application for ${role}${subjCo}`,
    '',
    salutation,
  ].join('\n');

  const tpl = profile?.quickApply?.templates?.[templateKey] ?? DEFAULT_TEMPLATES[templateKey];
  const vars: Record<string, string> = {
    role,
    company: coPhrase,
    companyPhrase: coPhrase,
    location,
    locationNote: locNote,
    locationPhrase: locPhrase,
    fullName: cand.fullName,
    shortLocation: cand.shortLocation,
  };

  const body = tpl.paragraphs.map((p) => interpolateTemplate(p, vars)).join('\n\n');
  return `${header}\n\n${body}\n\n${tpl.signOff}\n${cand.fullName}`;
}

export function buildQuickPitch(
  templateKey: QuickSwapTemplateKey,
  company: string,
  role: string,
  location: string,
  profile?: QuickApplyProfileInput | null,
): string {
  const { isGeneric } = cleanSalutation(company);
  const coPhrase = isGeneric ? 'your team' : company;
  const locPhrase = location ? ` in ${location}` : '';
  const cand = {
    fullName: profile?.candidate?.fullName?.trim() || EXAMPLE_CANDIDATE_DEFAULTS.fullName,
    shortLocation: profile?.candidate?.shortLocation?.trim() || EXAMPLE_CANDIDATE_DEFAULTS.shortLocation,
  };

  const tpl = profile?.quickApply?.templates?.[templateKey] ?? DEFAULT_TEMPLATES[templateKey];
  return interpolateTemplate(tpl.pitch, {
    role,
    company: coPhrase,
    companyPhrase: coPhrase,
    location,
    locationNote: location ? ` (${location})` : '',
    locationPhrase: locPhrase,
    fullName: cand.fullName,
    shortLocation: cand.shortLocation,
  });
}
