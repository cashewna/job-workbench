import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface CandidateInfo {
  fullName: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  location: string;
  shortLocation: string;
  portfolioUrl: string;
  github: string;
  visaStatus: string;
}

export interface SuburbHint {
  pattern: RegExp;
  resolved: string;
}

export interface CompiledLocationTier {
  kind: 'regex' | 'remote';
  score: number;
  localZone: boolean;
  directTransit: boolean;
  transitNote: string;
  pattern: RegExp | null;
  excludePattern: RegExp | null;
}

export interface CompiledLocationConfig {
  defaultLocation: string;
  homeLabel: string;
  metroLabel: string;
  genericCityPattern: RegExp;
  remoteResolvedLabel: string;
  remoteWorkPattern: RegExp;
  remoteOnsiteConflictPattern: RegExp;
  genericSuburbHints: SuburbHint[];
  tiers: CompiledLocationTier[];
  fallbackCityPattern: RegExp;
  fallbackCityScore: number;
  fallbackCityLocalZone: boolean;
  fallbackCityDirectTransit: boolean;
  fallbackCityNote: string;
  defaultScore: number;
}

export interface FitSummaryNotes {
  retail: string;
  officeAdmin: string;
  itSupport: string;
  tech: string;
}

export interface ResumeDef {
  key: string;
  file: string;
  subtitle: string;
}

export interface ReportPreset {
  name: string;
  documentTitlePrefix: string;
  heading: string;
  footerLabel: string;
  maxBytes: number;
  localeRegion: string;
}

export interface PortalConfig {
  defaultPortal: string;
  seekSiteKey: string;
  seekWhere: string;
}

export interface QuickApplyTemplate {
  paragraphs: string[];
  pitch: string;
  signOff: string;
}

export interface ProfileOverrides {
  candidateName: string | null;
  candidateContact: string | null;
  homeLabel: string | null;
  metroLabel: string | null;
  reportHeading: string | null;
  reportFooter: string | null;
  updatedAt: string | null;
}

export const EMPTY_PROFILE_OVERRIDES: ProfileOverrides = {
  candidateName: null,
  candidateContact: null,
  homeLabel: null,
  metroLabel: null,
  reportHeading: null,
  reportFooter: null,
  updatedAt: null,
};

export interface CompiledProfile {
  profileId: string;
  candidate: CandidateInfo;
  location: CompiledLocationConfig;
  fit: { summaryNotes: FitSummaryNotes };
  resumes: ResumeDef[];
  reportPreset: ReportPreset;
  portal: PortalConfig;
  quickApply: { templates: Record<string, QuickApplyTemplate> };
}

const DEFAULT_EXAMPLE_RAW = {
  schemaVersion: 1,
  profileId: 'example',
  candidate: {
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
  },
  location: {
    defaultLocation: 'Metro City',
    homeLabel: 'Local Zone',
    metroLabel: 'Direct Transit',
    genericCityPattern: '^(?:metro city(?:,\\s*example state)?(?:\\s*\\(hybrid\\))?)$',
    remoteResolvedLabel: 'Remote (Metro City)',
    remoteWorkPattern: '\\bremote\\b',
    remoteOnsiteConflictPattern: '\\b5 days\\b',
    genericSuburbHints: [
      { pattern: '\\b(?:central district|downtown|civic center)\\b', resolved: 'Central District, Metro City' },
      { pattern: '\\btech park\\b', resolved: 'Tech Park, Metro City' },
      { pattern: '\\bharborfront\\b', resolved: 'Harborfront, Metro City' },
      { pattern: '\\bnorthside\\b', resolved: 'Northside, Metro City' },
    ],
    tiers: [
      {
        kind: 'regex',
        score: 5.0,
        localZone: true,
        directTransit: true,
        transitNote: 'Direct Light Rail home corridor (0 transfers)',
        pattern: '\\b(northside|tech park|innovation hub|greenway)\\b',
      },
      {
        kind: 'regex',
        score: 4.7,
        localZone: false,
        directTransit: true,
        transitNote: 'Direct Downtown Rail (~25m)',
        pattern: '\\b(central district|downtown|civic center|harborfront)\\b',
      },
      {
        kind: 'remote',
        score: 4.6,
        localZone: false,
        directTransit: false,
        transitNote: 'Remote (no commute)',
      },
      {
        kind: 'regex',
        score: 4.3,
        localZone: false,
        directTransit: true,
        transitNote: 'Single-transfer regional rail (~35-45m)',
        pattern: '\\b(westgate|midtown|riverside|oakwood)\\b',
      },
      {
        kind: 'regex',
        score: 4.2,
        localZone: true,
        directTransit: false,
        transitNote: 'Local bus corridor (no rail station)',
        pattern: '\\b(local zone|hillview|ridgecrest)\\b',
      },
      {
        kind: 'regex',
        score: 3.5,
        localZone: false,
        directTransit: false,
        transitNote: 'Multi-transfer suburban bus (~60m)',
        pattern: '\\b(southbay|eastside|airport industrial)\\b',
      },
      {
        kind: 'regex',
        score: 2.4,
        localZone: false,
        directTransit: false,
        transitNote: 'Car-dependent outer industrial zone (~80m+)',
        pattern: '\\b(outer logistics park|far west depot)\\b',
      },
    ],
    fallbackCityPattern: '\\bmetro city\\b',
    fallbackCityScore: 4.2,
    fallbackCityLocalZone: false,
    fallbackCityDirectTransit: true,
    fallbackCityNote: 'Metro City (central transit assumed)',
    defaultScore: 4.0,
  },
  fit: {
    summaryNotes: {
      retail: 'Matches customer-facing retail sales, POS, and store operations experience',
      officeAdmin: 'Matches client triage, structured records, and administrative support',
      itSupport: 'Matches cross-OS troubleshooting, ticketing workflows, and Linux/network basics',
      tech: 'Matches software engineering, backend APIs, databases, and systems portfolio',
    },
  },
  resumes: [
    { key: 'Tech', file: 'Resume_Tech.pdf', subtitle: 'Software Engineering / DevOps / Systems' },
    { key: 'IT Support', file: 'Resume_IT_Support.pdf', subtitle: 'Service Desk / Level 1 Support / Helpdesk' },
    { key: 'Retail & Admin', file: 'Resume_Retail_Admin.pdf', subtitle: 'Retail Sales / Office Administration' },
  ],
  reportPreset: {
    name: 'generic',
    documentTitlePrefix: 'Job Search Activity Log',
    heading: 'Job Search Activity & Evidence Report',
    footerLabel: 'Job Search Activity Evidence',
    maxBytes: 3145728,
    localeRegion: 'US',
  },
  portal: {
    defaultPortal: 'SEEK',
    seekSiteKey: 'AU-Main',
    seekWhere: 'All Sydney NSW',
  },
  quickApply: {
    templates: {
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
    },
  },
};

export function compileProfile(rawInput: Record<string, unknown>): CompiledProfile {
  const root = rawInput ?? {};
  const candRaw = (root.candidate ?? {}) as Record<string, unknown>;
  const locRaw = (root.location ?? {}) as Record<string, unknown>;
  const fitRaw = (root.fit ?? {}) as Record<string, unknown>;
  const notesRaw = (fitRaw.summaryNotes ?? {}) as Record<string, unknown>;
  const repRaw = (root.reportPreset ?? {}) as Record<string, unknown>;
  const portRaw = (root.portal ?? {}) as Record<string, unknown>;
  const qaRaw = (root.quickApply ?? {}) as Record<string, unknown>;
  const tplRaw = (qaRaw.templates ?? {}) as Record<string, Record<string, unknown>>;

  const genericHints = Array.isArray(locRaw.genericSuburbHints)
    ? locRaw.genericSuburbHints
        .map((h) => {
          const obj = (h ?? {}) as Record<string, unknown>;
          const pat = String(obj.pattern ?? '');
          const resolved = String(obj.resolved ?? '');
          return pat && resolved ? { pattern: new RegExp(pat, 'i'), resolved } : null;
        })
        .filter((x): x is SuburbHint => x !== null)
    : [];

  const tiers: CompiledLocationTier[] = Array.isArray(locRaw.tiers)
    ? locRaw.tiers.map((t) => {
        const obj = (t ?? {}) as Record<string, unknown>;
        const kind = obj.kind === 'remote' ? 'remote' : 'regex';
        const pat = obj.pattern ? String(obj.pattern) : '';
        const ex = obj.excludePattern ? String(obj.excludePattern) : '';
        return {
          kind,
          score: Number(obj.score ?? 4.0),
          localZone: Boolean(obj.localZone),
          directTransit: Boolean(obj.directTransit),
          transitNote: String(obj.transitNote ?? ''),
          pattern: pat ? new RegExp(pat) : null,
          excludePattern: ex ? new RegExp(ex) : null,
        };
      })
    : [];

  const resumes: ResumeDef[] = Array.isArray(root.resumes)
    ? root.resumes
        .map((r) => {
          const obj = (r ?? {}) as Record<string, unknown>;
          return {
            key: String(obj.key ?? ''),
            file: String(obj.file ?? ''),
            subtitle: String(obj.subtitle ?? ''),
          };
        })
        .filter((r) => r.key && r.file)
    : [];

  const templates: Record<string, QuickApplyTemplate> = {};
  for (const [k, v] of Object.entries(tplRaw)) {
    templates[k] = {
      paragraphs: Array.isArray(v?.paragraphs) ? v.paragraphs.map(String) : [],
      pitch: String(v?.pitch ?? ''),
      signOff: String(v?.signOff ?? 'Yours sincerely,'),
    };
  }

  return {
    profileId: String(root.profileId ?? 'example'),
    candidate: {
      fullName: String(candRaw.fullName ?? 'Alex Rivera'),
      firstName: String(candRaw.firstName ?? 'Alex'),
      lastName: String(candRaw.lastName ?? 'Rivera'),
      email: String(candRaw.email ?? 'alex@example.com'),
      phone: String(candRaw.phone ?? ''),
      location: String(candRaw.location ?? 'Metro City'),
      shortLocation: String(candRaw.shortLocation ?? 'Metro City'),
      portfolioUrl: String(candRaw.portfolioUrl ?? ''),
      github: String(candRaw.github ?? ''),
      visaStatus: String(candRaw.visaStatus ?? ''),
    },
    location: {
      defaultLocation: String(locRaw.defaultLocation ?? 'Metro City'),
      homeLabel: String(locRaw.homeLabel ?? 'Local Zone'),
      metroLabel: String(locRaw.metroLabel ?? 'Direct Transit'),
      genericCityPattern: new RegExp(String(locRaw.genericCityPattern ?? '^$'), 'i'),
      remoteResolvedLabel: String(locRaw.remoteResolvedLabel ?? 'Remote'),
      remoteWorkPattern: new RegExp(String(locRaw.remoteWorkPattern ?? '\\bremote\\b')),
      remoteOnsiteConflictPattern: new RegExp(String(locRaw.remoteOnsiteConflictPattern ?? '\\b5 days\\b'), 'i'),
      genericSuburbHints: genericHints,
      tiers,
      fallbackCityPattern: new RegExp(String(locRaw.fallbackCityPattern ?? '^$')),
      fallbackCityScore: Number(locRaw.fallbackCityScore ?? 4.0),
      fallbackCityLocalZone: Boolean(locRaw.fallbackCityLocalZone),
      fallbackCityDirectTransit: Boolean(locRaw.fallbackCityDirectTransit),
      fallbackCityNote: String(locRaw.fallbackCityNote ?? ''),
      defaultScore: Number(locRaw.defaultScore ?? 4.0),
    },
    fit: {
      summaryNotes: {
        retail: String(notesRaw.retail ?? ''),
        officeAdmin: String(notesRaw.officeAdmin ?? ''),
        itSupport: String(notesRaw.itSupport ?? ''),
        tech: String(notesRaw.tech ?? ''),
      },
    },
    resumes,
    reportPreset: {
      name: String(repRaw.name ?? 'generic'),
      documentTitlePrefix: String(repRaw.documentTitlePrefix ?? 'Job Search Activity Log'),
      heading: String(repRaw.heading ?? 'Job Search Activity & Evidence Report'),
      footerLabel: String(repRaw.footerLabel ?? 'Job Search Activity Evidence'),
      maxBytes: Number(repRaw.maxBytes ?? 3 * 1024 * 1024),
      localeRegion: String(repRaw.localeRegion ?? 'US'),
    },
    portal: {
      defaultPortal: String(portRaw.defaultPortal ?? 'SEEK'),
      seekSiteKey: String(portRaw.seekSiteKey ?? 'AU-Main'),
      seekWhere: String(portRaw.seekWhere ?? 'All Sydney NSW'),
    },
    quickApply: { templates },
  };
}

const DEFAULT_EXAMPLE_PROFILE = compileProfile(DEFAULT_EXAMPLE_RAW);

export function defaultExampleProfile(): CompiledProfile {
  return DEFAULT_EXAMPLE_PROFILE;
}

export function loadProfileFromFile(filePath: string): CompiledProfile {
  const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
  return compileProfile(parsed);
}

export function loadProfile(profileDir?: string | null): CompiledProfile {
  if (!profileDir) return DEFAULT_EXAMPLE_PROFILE;
  const filePath = join(profileDir, 'profile.json');
  if (!existsSync(filePath)) return DEFAULT_EXAMPLE_PROFILE;
  return loadProfileFromFile(filePath);
}

export function formatCandidateContact(cand: CandidateInfo): string {
  return [cand.shortLocation, cand.email].filter((s) => Boolean(s && s.trim())).join(' · ');
}
