import { defaultExampleProfile, type CompiledProfile } from './profile.ts';
import type { JdIntel, LocationScore } from './types.ts';

export function scoreLocation(
  rawLocation: string | undefined,
  role: string | undefined,
  jdInfo?: JdIntel,
  profile: CompiledProfile = defaultExampleProfile(),
): LocationScore {
  const cfg = profile.location;
  const jdParts: string[] = [];
  if (jdInfo) {
    if (jdInfo.resolvedLocation) jdParts.push(jdInfo.resolvedLocation);
    if (jdInfo.locationLabel) jdParts.push(jdInfo.locationLabel);
    if (jdInfo.teaser) jdParts.push(jdInfo.teaser);
    if (jdInfo.bulletPoints) jdParts.push(...jdInfo.bulletPoints.filter(Boolean));
    if (jdInfo.jdSummary) jdParts.push(jdInfo.jdSummary);
  }
  const jdText = jdParts.join(' ');

  let resolvedLocation = (rawLocation ?? '').trim() || cfg.defaultLocation;
  if (jdInfo?.resolvedLocation) {
    resolvedLocation = jdInfo.resolvedLocation;
  } else if (cfg.genericCityPattern.test(resolvedLocation)) {
    const probe = `${role ?? ''} ${jdText}`;
    const arr = jdInfo?.workArrangement ?? '';
    let matchedHint = false;
    for (const hint of cfg.genericSuburbHints) {
      if (hint.pattern.test(probe)) {
        resolvedLocation = hint.resolved;
        matchedHint = true;
        break;
      }
    }
    if (!matchedHint && /^remote$/i.test(arr)) {
      resolvedLocation = cfg.remoteResolvedLabel;
    }
  }

  const locLower = resolvedLocation.toLowerCase();
  const roleLower = (role ?? '').toLowerCase();
  const combined = `${locLower} ${roleLower}`;
  const workArr = jdInfo?.workArrangement ?? '';

  let locScore = cfg.defaultScore;
  let hills = false;
  let metroCbd = false;
  let transitNote = '';
  let matched = false;

  for (const tier of cfg.tiers) {
    if (tier.kind === 'remote') {
      const isRemote =
        cfg.remoteWorkPattern.test(locLower) ||
        (/^remote$/i.test(workArr) && !cfg.remoteOnsiteConflictPattern.test(jdText));
      if (isRemote) {
        locScore = tier.score;
        hills = tier.localZone;
        metroCbd = tier.directTransit;
        transitNote = tier.transitNote;
        matched = true;
        break;
      }
    } else if (tier.pattern && tier.pattern.test(combined)) {
      if (tier.excludePattern && tier.excludePattern.test(combined)) {
        continue;
      }
      locScore = tier.score;
      hills = tier.localZone;
      metroCbd = tier.directTransit;
      transitNote = tier.transitNote;
      matched = true;
      break;
    }
  }

  if (!matched && cfg.fallbackCityPattern.test(locLower)) {
    locScore = cfg.fallbackCityScore;
    hills = cfg.fallbackCityLocalZone;
    metroCbd = cfg.fallbackCityDirectTransit;
    transitNote = cfg.fallbackCityNote;
  }

  return {
    resolvedLocation,
    locScore,
    hills,
    metroCbd,
    transitNote,
  };
}
