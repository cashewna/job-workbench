package dev.khong.workbench.domain;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Resolves generic "Sydney NSW" into explicit suburbs when named in JD/role text
 * and scores public-transport proximity from Rouse Hill (no driver's licence).
 */
public final class LocationScorer {

    private static final Pattern GENERIC_SYDNEY = Pattern.compile(
            "^(?:sydney(?:,\\s*nsw|\\s+nsw)?(?:\\s*\\(hybrid\\))?|sydney,\\s*new south wales,\\s*australia)$",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern P_CBD_HINT = Pattern.compile("\\b(?:sydney cbd|sydney's cbd|cbd offices?|cbd location|cbd barristers|cbd medical|martin place|barangaroo|wynyard|town hall|qvb|the strand|sydney central|close to central station)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_MAC_PARK = Pattern.compile("\\bmacquarie park\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_NORTH_SYDNEY = Pattern.compile("\\bnorth sydney\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_ST_LEONARDS_HINT = Pattern.compile("\\bst\\.?\\s*leonards\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_CROWS_NEST = Pattern.compile("\\bcrows nest\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_SURRY_HILLS = Pattern.compile("\\bsurry hills\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_EVELEIGH = Pattern.compile("\\beveleigh\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_PARRAMATTA = Pattern.compile("\\bparramatta\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_PYRMONT = Pattern.compile("\\bpyrmont\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_LEICHHARDT = Pattern.compile("\\bleichhardt\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_BROADWAY = Pattern.compile("\\bbroadway\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_PENNANT_HILLS_HINT = Pattern.compile("\\bpennant hills\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_RANDWICK = Pattern.compile("\\brandwick\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_WEST_RYDE = Pattern.compile("\\bwest ryde\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_RHODES = Pattern.compile("\\brhodes\\b", Pattern.CASE_INSENSITIVE);

    private static final Pattern TIER_50 = Pattern.compile("\\b(rouse hill|tallawong|kellyville|bella vista|norwest|castle hill|castle towers|cherrybrook|epping|macquarie park|macquarie university|north ryde|chatswood)\\b");
    private static final Pattern TIER_48 = Pattern.compile("\\b(crows nest|victoria cross|north sydney)\\b");
    private static final Pattern TIER_47 = Pattern.compile("\\b(barangaroo|martin place|sydney cbd|gadigal|wynyard|town hall|qvb|the strand|sydney central)\\b");
    private static final Pattern TIER_46 = Pattern.compile("\\b(central station|surry hills|ultimo|broadway|haymarket|eveleigh|redfern|waterloo)\\b");
    private static final Pattern TIER_45 = Pattern.compile("\\b(st\\.?\\s*leonards|artarmon|sydenham)\\b");
    private static final Pattern TIER_44 = Pattern.compile("\\b((?<!west\\s)pennant hills|thornleigh|rhodes|west ryde|meadowbank)\\b");
    private static final Pattern TIER_43 = Pattern.compile("\\b(blacktown|parramatta|westmead|harris park|hornsby|asquith|pyrmont)\\b");
    private static final Pattern TIER_42_HILLS = Pattern.compile("\\b(baulkham hills|winston hills|west pennant hills|hills district)\\b");
    private static final Pattern TIER_39 = Pattern.compile("\\b(bondi junction|newtown|camperdown|potts point|paddington|lane cove)\\b");
    private static final Pattern TIER_37 = Pattern.compile("\\b(alexandria|mascot|moore park|leichhardt|glebe|auburn|lidcombe|seven hills|mount druitt|doonside)\\b");
    private static final Pattern TIER_35 = Pattern.compile("\\b(homebush|sydney olympic park|carlingford|north rocks|gladesville|drummoyne|five dock|rozelle|western sydney)\\b");
    private static final Pattern TIER_32 = Pattern.compile("\\bsydney international airport\\b");
    private static final Pattern TIER_30 = Pattern.compile("\\b(randwick|double bay|rose bay|bellevue hill|hillsdale|botany|rockdale|hurstville|riverwood)\\b");
    private static final Pattern TIER_28 = Pattern.compile("\\bdural\\b");
    private static final Pattern TIER_24 = Pattern.compile("\\b(eastern creek|glendenning|arndell park|prospect|wetherill park|smithfield|yennora|villawood|yagoona|lakemba)\\b");
    private static final Pattern TIER_22 = Pattern.compile("\\b(penrith|st marys|erskine park|warwick farm|liverpool|casula|west hoxton|ingleburn|campbelltown|sutherland|kirrawee|caringbah|belrose|brookvale|mona vale)\\b");
    private static final Pattern TIER_18 = Pattern.compile("\\bglenorie\\b");
    private static final Pattern REMOTE_WORD = Pattern.compile("\\bremote\\b");
    private static final Pattern FIVE_DAYS = Pattern.compile("\\b5 days\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern SYDNEY_WORD = Pattern.compile("\\bsydney\\b");

    private LocationScorer() {}

    public static LocationScore score(String rawLocation, String role, JdIntel jdInfo) {
        StringBuilder jdBuilder = new StringBuilder();
        if (jdInfo != null) {
            appendPart(jdBuilder, jdInfo.resolvedLocation());
            appendPart(jdBuilder, jdInfo.locationLabel());
            appendPart(jdBuilder, jdInfo.teaser());
            for (String b : jdInfo.safeBulletPoints()) appendPart(jdBuilder, b);
            appendPart(jdBuilder, jdInfo.jdSummary());
        }
        String jdText = jdBuilder.toString();

        String resolvedLocation = (rawLocation == null || rawLocation.isEmpty()) ? "Sydney NSW" : rawLocation.trim();
        if (resolvedLocation.isEmpty()) resolvedLocation = "Sydney NSW";

        if (jdInfo != null && jdInfo.resolvedLocation() != null && !jdInfo.resolvedLocation().isEmpty()) {
            resolvedLocation = jdInfo.resolvedLocation();
        } else if (GENERIC_SYDNEY.matcher(resolvedLocation).matches()) {
            String probe = (role == null ? "" : role) + " " + jdText;
            String arr = jdInfo != null && jdInfo.workArrangement() != null ? jdInfo.workArrangement() : "";
            if (P_CBD_HINT.matcher(probe).find()) resolvedLocation = "Sydney CBD, NSW";
            else if (P_MAC_PARK.matcher(probe).find()) resolvedLocation = "Macquarie Park, NSW";
            else if (P_NORTH_SYDNEY.matcher(probe).find()) resolvedLocation = "North Sydney, NSW";
            else if (P_ST_LEONARDS_HINT.matcher(probe).find()) resolvedLocation = "St Leonards, NSW";
            else if (P_CROWS_NEST.matcher(probe).find()) resolvedLocation = "Crows Nest, NSW";
            else if (P_SURRY_HILLS.matcher(probe).find()) resolvedLocation = "Surry Hills, NSW";
            else if (P_EVELEIGH.matcher(probe).find()) resolvedLocation = "Eveleigh, NSW";
            else if (P_PARRAMATTA.matcher(probe).find()) resolvedLocation = "Parramatta, NSW";
            else if (P_PYRMONT.matcher(probe).find()) resolvedLocation = "Pyrmont, NSW";
            else if (P_LEICHHARDT.matcher(probe).find()) resolvedLocation = "Leichhardt, NSW";
            else if (P_BROADWAY.matcher(probe).find()) resolvedLocation = "Ultimo / Broadway, NSW";
            else if (P_PENNANT_HILLS_HINT.matcher(probe).find()) resolvedLocation = "Pennant Hills, NSW";
            else if (P_RANDWICK.matcher(probe).find()) resolvedLocation = "Randwick, NSW";
            else if (P_WEST_RYDE.matcher(probe).find()) resolvedLocation = "West Ryde, NSW";
            else if (P_RHODES.matcher(probe).find()) resolvedLocation = "Rhodes, NSW";
            else if ("remote".equalsIgnoreCase(arr)) resolvedLocation = "Remote (Sydney NSW)";
        }

        String locLower = resolvedLocation.toLowerCase(Locale.ROOT);
        String roleLower = role == null ? "" : role.toLowerCase(Locale.ROOT);
        String combined = locLower + " " + roleLower;
        String workArr = jdInfo != null && jdInfo.workArrangement() != null ? jdInfo.workArrangement() : "";

        double locScore = 4.0;
        boolean hills = false;
        boolean metroCbd = false;
        String transitNote = "";

        if (TIER_50.matcher(combined).find()) {
            locScore = 5.0;
            hills = true;
            metroCbd = true;
            transitNote = "Direct M1 Metro NW (0 transfers)";
        } else if (TIER_48.matcher(combined).find()) {
            locScore = 4.8;
            metroCbd = true;
            transitNote = "Direct M1 Metro Lower North Shore (0 transfers, ~38m)";
        } else if (TIER_47.matcher(combined).find()) {
            locScore = 4.7;
            metroCbd = true;
            transitNote = "Direct M1 Metro CBD (0 transfers, ~44m)";
        } else if (TIER_46.matcher(combined).find()) {
            locScore = 4.6;
            metroCbd = true;
            transitNote = "Direct M1 Metro Central/South (0 transfers, ~47m)";
        } else if (REMOTE_WORD.matcher(locLower).find() || ("remote".equalsIgnoreCase(workArr) && !FIVE_DAYS.matcher(jdText).find())) {
            locScore = 4.6;
            transitNote = "Remote within Australia (no commute)";
        } else if (TIER_45.matcher(combined).find()) {
            locScore = 4.5;
            metroCbd = true;
            transitNote = "1-stop rail off M1 Metro (~42–52m)";
        } else if (TIER_44.matcher(combined).find()) {
            locScore = 4.4;
            metroCbd = true;
            transitNote = "Metro to Epping + T9 rail (~35–45m)";
        } else if (TIER_43.matcher(combined).find()) {
            locScore = 4.3;
            metroCbd = true;
            transitNote = "Direct T-way bus / Metro+rail hub (~35–55m)";
        } else if (TIER_42_HILLS.matcher(combined).find()) {
            locScore = 4.2;
            hills = true;
            transitNote = "Hills bus corridor (no Metro station)";
        } else if (TIER_39.matcher(combined).find()) {
            locScore = 3.9;
            transitNote = "Metro + 1 inner train/bus (~50–60m)";
        } else if (TIER_37.matcher(combined).find()) {
            locScore = 3.7;
            transitNote = "1–2 transfers rail/bus (~55–65m)";
        } else if (TIER_35.matcher(combined).find()) {
            locScore = 3.5;
            transitNote = "Multi-transfer bus/rail (~60–75m, no direct rail)";
        } else if (TIER_32.matcher(combined).find()) {
            locScore = 3.2;
            transitNote = "Sydney Airport (far south)";
        } else if (TIER_30.matcher(combined).find()) {
            locScore = 3.0;
            transitNote = "Long multi-transfer commute (65–80m)";
        } else if (TIER_28.matcher(combined).find()) {
            locScore = 2.8;
            transitNote = "Car-dependent semi-rural (no rail, 60–75m bus + walk)";
        } else if (TIER_24.matcher(combined).find()) {
            locScore = 2.4;
            transitNote = "Car-dependent industrial (no train, 70–95m multi-bus)";
        } else if (TIER_22.matcher(combined).find()) {
            locScore = 2.2;
            transitNote = "Far outer Sydney / no practical PT (80–120m+)";
        } else if (TIER_18.matcher(combined).find()) {
            locScore = 1.8;
            transitNote = "Rural / unreachable by public transport without a car";
        } else if (SYDNEY_WORD.matcher(locLower).find()) {
            locScore = 4.2;
            metroCbd = true;
            transitNote = "Sydney (CBD/Metro corridor assumed)";
        }

        return new LocationScore(resolvedLocation, locScore, hills, metroCbd, transitNote);
    }

    private static void appendPart(StringBuilder sb, String part) {
        if (part != null && !part.isEmpty()) {
            if (!sb.isEmpty()) sb.append(' ');
            sb.append(part);
        }
    }
}
