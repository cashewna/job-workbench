import type { JdIntel, LocationScore } from './types.ts';

const GENERIC_SYDNEY = /^(?:sydney(?:,\s*nsw|\s+nsw)?(?:\s*\(hybrid\))?|sydney,\s*new south wales,\s*australia)$/i;
const P_CBD_HINT = /\b(?:sydney cbd|sydney's cbd|cbd offices?|cbd location|cbd barristers|cbd medical|martin place|barangaroo|wynyard|town hall|qvb|the strand|sydney central|close to central station)\b/i;
const P_MAC_PARK = /\bmacquarie park\b/i;
const P_NORTH_SYDNEY = /\bnorth sydney\b/i;
const P_ST_LEONARDS_HINT = /\bst\.?\s*leonards\b/i;
const P_CROWS_NEST = /\bcrows nest\b/i;
const P_SURRY_HILLS = /\bsurry hills\b/i;
const P_EVELEIGH = /\beveleigh\b/i;
const P_PARRAMATTA = /\bparramatta\b/i;
const P_PYRMONT = /\bpyrmont\b/i;
const P_LEICHHARDT = /\bleichhardt\b/i;
const P_BROADWAY = /\bbroadway\b/i;
const P_PENNANT_HILLS_HINT = /\bpennant hills\b/i;
const P_RANDWICK = /\brandwick\b/i;
const P_WEST_RYDE = /\bwest ryde\b/i;
const P_RHODES = /\brhodes\b/i;

const TIER_50 = /\b(rouse hill|tallawong|kellyville|bella vista|norwest|castle hill|castle towers|cherrybrook|epping|macquarie park|macquarie university|north ryde|chatswood)\b/;
const TIER_48 = /\b(crows nest|victoria cross|north sydney)\b/;
const TIER_47 = /\b(barangaroo|martin place|sydney cbd|gadigal|wynyard|town hall|qvb|the strand|sydney central)\b/;
const TIER_46 = /\b(central station|surry hills|ultimo|broadway|haymarket|eveleigh|redfern|waterloo)\b/;
const TIER_45 = /\b(st\.?\s*leonards|artarmon|sydenham)\b/;
const TIER_44 = /\b((?<!west\s)pennant hills|thornleigh|rhodes|west ryde|meadowbank)\b/;
const TIER_43 = /\b(blacktown|parramatta|westmead|harris park|hornsby|asquith|pyrmont)\b/;
const TIER_42_HILLS = /\b(baulkham hills|winston hills|west pennant hills|hills district)\b/;
const TIER_39 = /\b(bondi junction|newtown|camperdown|potts point|paddington|lane cove)\b/;
const TIER_37 = /\b(alexandria|mascot|moore park|leichhardt|glebe|auburn|lidcombe|seven hills|mount druitt|doonside)\b/;
const TIER_35 = /\b(homebush|sydney olympic park|carlingford|north rocks|gladesville|drummoyne|five dock|rozelle|western sydney)\b/;
const TIER_32 = /\bsydney international airport\b/;
const TIER_30 = /\b(randwick|double bay|rose bay|bellevue hill|hillsdale|botany|rockdale|hurstville|riverwood)\b/;
const TIER_28 = /\bdural\b/;
const TIER_24 = /\b(eastern creek|glendenning|arndell park|prospect|wetherill park|smithfield|yennora|villawood|yagoona|lakemba)\b/;
const TIER_22 = /\b(penrith|st marys|erskine park|warwick farm|liverpool|casula|west hoxton|ingleburn|campbelltown|sutherland|kirrawee|caringbah|belrose|brookvale|mona vale)\b/;
const TIER_18 = /\bglenorie\b/;
const REMOTE_WORD = /\bremote\b/;
const FIVE_DAYS = /\b5 days\b/i;
const SYDNEY_WORD = /\bsydney\b/;

export function scoreLocation(rawLocation: string | undefined, role: string | undefined, jdInfo?: JdIntel): LocationScore {
  const jdParts: string[] = [];
  if (jdInfo) {
    if (jdInfo.resolvedLocation) jdParts.push(jdInfo.resolvedLocation);
    if (jdInfo.locationLabel) jdParts.push(jdInfo.locationLabel);
    if (jdInfo.teaser) jdParts.push(jdInfo.teaser);
    if (jdInfo.bulletPoints) jdParts.push(...jdInfo.bulletPoints.filter(Boolean));
    if (jdInfo.jdSummary) jdParts.push(jdInfo.jdSummary);
  }
  const jdText = jdParts.join(' ');

  let resolvedLocation = (rawLocation ?? '').trim() || 'Sydney NSW';
  if (jdInfo?.resolvedLocation) {
    resolvedLocation = jdInfo.resolvedLocation;
  } else if (GENERIC_SYDNEY.test(resolvedLocation)) {
    const probe = `${role ?? ''} ${jdText}`;
    const arr = jdInfo?.workArrangement ?? '';
    if (P_CBD_HINT.test(probe)) resolvedLocation = 'Sydney CBD, NSW';
    else if (P_MAC_PARK.test(probe)) resolvedLocation = 'Macquarie Park, NSW';
    else if (P_NORTH_SYDNEY.test(probe)) resolvedLocation = 'North Sydney, NSW';
    else if (P_ST_LEONARDS_HINT.test(probe)) resolvedLocation = 'St Leonards, NSW';
    else if (P_CROWS_NEST.test(probe)) resolvedLocation = 'Crows Nest, NSW';
    else if (P_SURRY_HILLS.test(probe)) resolvedLocation = 'Surry Hills, NSW';
    else if (P_EVELEIGH.test(probe)) resolvedLocation = 'Eveleigh, NSW';
    else if (P_PARRAMATTA.test(probe)) resolvedLocation = 'Parramatta, NSW';
    else if (P_PYRMONT.test(probe)) resolvedLocation = 'Pyrmont, NSW';
    else if (P_LEICHHARDT.test(probe)) resolvedLocation = 'Leichhardt, NSW';
    else if (P_BROADWAY.test(probe)) resolvedLocation = 'Ultimo / Broadway, NSW';
    else if (P_PENNANT_HILLS_HINT.test(probe)) resolvedLocation = 'Pennant Hills, NSW';
    else if (P_RANDWICK.test(probe)) resolvedLocation = 'Randwick, NSW';
    else if (P_WEST_RYDE.test(probe)) resolvedLocation = 'West Ryde, NSW';
    else if (P_RHODES.test(probe)) resolvedLocation = 'Rhodes, NSW';
    else if (/^remote$/i.test(arr)) resolvedLocation = 'Remote (Sydney NSW)';
  }

  const locLower = resolvedLocation.toLowerCase();
  const roleLower = (role ?? '').toLowerCase();
  const combined = `${locLower} ${roleLower}`;
  const workArr = jdInfo?.workArrangement ?? '';

  let locScore = 4.0;
  let hills = false;
  let metroCbd = false;
  let transitNote = '';

  if (TIER_50.test(combined)) {
    locScore = 5.0;
    hills = true;
    metroCbd = true;
    transitNote = 'Direct M1 Metro NW (0 transfers)';
  } else if (TIER_48.test(combined)) {
    locScore = 4.8;
    metroCbd = true;
    transitNote = 'Direct M1 Metro Lower North Shore (0 transfers, ~38m)';
  } else if (TIER_47.test(combined)) {
    locScore = 4.7;
    metroCbd = true;
    transitNote = 'Direct M1 Metro CBD (0 transfers, ~44m)';
  } else if (TIER_46.test(combined)) {
    locScore = 4.6;
    metroCbd = true;
    transitNote = 'Direct M1 Metro Central/South (0 transfers, ~47m)';
  } else if (REMOTE_WORD.test(locLower) || (/^remote$/i.test(workArr) && !FIVE_DAYS.test(jdText))) {
    locScore = 4.6;
    transitNote = 'Remote within Australia (no commute)';
  } else if (TIER_45.test(combined)) {
    locScore = 4.5;
    metroCbd = true;
    transitNote = '1-stop rail off M1 Metro (~42–52m)';
  } else if (TIER_44.test(combined)) {
    locScore = 4.4;
    metroCbd = true;
    transitNote = 'Metro to Epping + T9 rail (~35–45m)';
  } else if (TIER_43.test(combined)) {
    locScore = 4.3;
    metroCbd = true;
    transitNote = 'Direct T-way bus / Metro+rail hub (~35–55m)';
  } else if (TIER_42_HILLS.test(combined)) {
    locScore = 4.2;
    hills = true;
    transitNote = 'Hills bus corridor (no Metro station)';
  } else if (TIER_39.test(combined)) {
    locScore = 3.9;
    transitNote = 'Metro + 1 inner train/bus (~50–60m)';
  } else if (TIER_37.test(combined)) {
    locScore = 3.7;
    transitNote = '1–2 transfers rail/bus (~55–65m)';
  } else if (TIER_35.test(combined)) {
    locScore = 3.5;
    transitNote = 'Multi-transfer bus/rail (~60–75m, no direct rail)';
  } else if (TIER_32.test(combined)) {
    locScore = 3.2;
    transitNote = 'Sydney Airport (far south)';
  } else if (TIER_30.test(combined)) {
    locScore = 3.0;
    transitNote = 'Long multi-transfer commute (65–80m)';
  } else if (TIER_28.test(combined)) {
    locScore = 2.8;
    transitNote = 'Car-dependent semi-rural (no rail, 60–75m bus + walk)';
  } else if (TIER_24.test(combined)) {
    locScore = 2.4;
    transitNote = 'Car-dependent industrial (no train, 70–95m multi-bus)';
  } else if (TIER_22.test(combined)) {
    locScore = 2.2;
    transitNote = 'Far outer Sydney / no practical PT (80–120m+)';
  } else if (TIER_18.test(combined)) {
    locScore = 1.8;
    transitNote = 'Rural / unreachable by public transport without a car';
  } else if (SYDNEY_WORD.test(locLower)) {
    locScore = 4.2;
    metroCbd = true;
    transitNote = 'Sydney (CBD/Metro corridor assumed)';
  }

  return { resolvedLocation, locScore, hills, metroCbd, transitNote };
}
