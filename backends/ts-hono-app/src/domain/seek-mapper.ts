import type { SeekJobMetadata } from './types.ts';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const WHITESPACE = /[\r\n\t]+|\s+/g;

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(WHITESPACE, ' ').trim();
}

export function parseSeekApiItem(item: Record<string, unknown> | null | undefined, fallbackSeekId = ''): SeekJobMetadata {
  if (!item) {
    return {
      seekId: fallbackSeekId,
      title: '',
      role: '',
      company: '',
      location: '',
      workType: '',
      postedDate: '',
      salaryLabel: '',
      teaser: '',
      bulletPoints: [],
      classification: '',
      subclassification: '',
      workArrangement: '',
    };
  }

  const classifications = Array.isArray(item.classifications) ? item.classifications : [];
  const cls = (classifications[0] as Record<string, unknown> | undefined) ?? undefined;
  const locations = Array.isArray(item.locations) ? item.locations : [];
  const loc = (locations[0] as Record<string, unknown> | undefined) ?? undefined;

  let workType = '';
  if (Array.isArray(item.workTypes)) {
    for (const o of item.workTypes) {
      const c = cleanStr(o);
      if (c) {
        workType = c;
        break;
      }
    }
  }

  const bulletPoints: string[] = [];
  if (Array.isArray(item.bulletPoints)) {
    for (const o of item.bulletPoints) {
      const c = cleanStr(o);
      if (c) bulletPoints.push(c);
    }
  }

  let workArrangement = '';
  if (item.workArrangements && typeof item.workArrangements === 'object') {
    const wa = item.workArrangements as Record<string, unknown>;
    workArrangement = cleanStr(wa.displayText);
    if (!workArrangement && Array.isArray(wa.data)) {
      const labels: string[] = [];
      for (const d of wa.data) {
        if (d && typeof d === 'object') {
          const dm = d as Record<string, unknown>;
          const lbl = dm.label;
          const text =
            lbl && typeof lbl === 'object' ? cleanStr((lbl as Record<string, unknown>).text) : cleanStr(lbl);
          if (text) labels.push(text);
        }
      }
      workArrangement = labels.join(', ');
    }
  }

  const rawListingDate = item.listingDate === null || item.listingDate === undefined ? '' : String(item.listingDate);
  const rawDate = rawListingDate.length >= 10 ? rawListingDate.slice(0, 10) : rawListingDate;
  const postedDate = ISO_DATE.test(rawDate) ? rawDate : '';

  const seekId = item.id !== null && item.id !== undefined ? String(item.id) : fallbackSeekId;
  const title = cleanStr(item.title);

  let company = cleanStr(item.companyName);
  if (!company && item.advertiser && typeof item.advertiser === 'object') {
    company = cleanStr((item.advertiser as Record<string, unknown>).description);
  }
  if (!company && item.employer && typeof item.employer === 'object') {
    company = cleanStr((item.employer as Record<string, unknown>).name);
  }

  const classification =
    cls?.classification && typeof cls.classification === 'object'
      ? cleanStr((cls.classification as Record<string, unknown>).description)
      : '';
  const subclassification =
    cls?.subclassification && typeof cls.subclassification === 'object'
      ? cleanStr((cls.subclassification as Record<string, unknown>).description)
      : '';

  return {
    seekId,
    title,
    role: title,
    company,
    location: loc ? cleanStr(loc.label) : '',
    workType,
    postedDate,
    salaryLabel: cleanStr(item.salaryLabel),
    teaser: cleanStr(item.teaser),
    bulletPoints,
    classification,
    subclassification,
    workArrangement,
  };
}
