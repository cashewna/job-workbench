package dev.khong.workbench.domain;

import dev.khong.workbench.domain.WorkbenchProfile.CompiledLocation;
import dev.khong.workbench.domain.WorkbenchProfile.LocationTier;
import dev.khong.workbench.domain.WorkbenchProfile.SuburbHint;

import java.util.Locale;

/**
 * Resolves generic metro locations into explicit districts/suburbs when named in JD/role text
 * and scores commute proximity using the pre-compiled active WorkbenchProfile rubric.
 */
public final class LocationScorer {

    private LocationScorer() {}

    public static LocationScore score(String rawLocation, String role, JdIntel jdInfo) {
        return score(rawLocation, role, jdInfo, ProfileLoader.defaultExample());
    }

    public static LocationScore score(String rawLocation, String role, JdIntel jdInfo, WorkbenchProfile profile) {
        WorkbenchProfile effectiveProfile = profile == null ? ProfileLoader.defaultExample() : profile;
        CompiledLocation cfg = effectiveProfile.location();

        StringBuilder jdBuilder = new StringBuilder();
        if (jdInfo != null) {
            appendPart(jdBuilder, jdInfo.resolvedLocation());
            appendPart(jdBuilder, jdInfo.locationLabel());
            appendPart(jdBuilder, jdInfo.teaser());
            for (String b : jdInfo.safeBulletPoints()) appendPart(jdBuilder, b);
            appendPart(jdBuilder, jdInfo.jdSummary());
        }
        String jdText = jdBuilder.toString();

        String resolvedLocation = (rawLocation == null || rawLocation.trim().isEmpty())
                ? cfg.defaultLocation()
                : rawLocation.trim();

        if (jdInfo != null && jdInfo.resolvedLocation() != null && !jdInfo.resolvedLocation().isEmpty()) {
            resolvedLocation = jdInfo.resolvedLocation();
        } else if (cfg.genericCityPattern().matcher(resolvedLocation).matches()) {
            String probe = (role == null ? "" : role) + " " + jdText;
            String arr = jdInfo != null && jdInfo.workArrangement() != null ? jdInfo.workArrangement() : "";
            boolean matchedHint = false;
            for (SuburbHint hint : cfg.genericSuburbHints()) {
                if (hint.pattern().matcher(probe).find()) {
                    resolvedLocation = hint.resolved();
                    matchedHint = true;
                    break;
                }
            }
            if (!matchedHint && "remote".equalsIgnoreCase(arr)) {
                resolvedLocation = cfg.remoteResolvedLabel();
            }
        }

        String locLower = resolvedLocation.toLowerCase(Locale.ROOT);
        String roleLower = role == null ? "" : role.toLowerCase(Locale.ROOT);
        String combined = locLower + " " + roleLower;
        String workArr = jdInfo != null && jdInfo.workArrangement() != null ? jdInfo.workArrangement() : "";

        double locScore = cfg.defaultScore();
        boolean localZone = false;
        boolean directTransit = false;
        String transitNote = "";
        boolean matchedTier = false;

        for (LocationTier tier : cfg.tiers()) {
            if ("remote".equals(tier.kind())) {
                boolean isRemote = cfg.remoteWorkPattern().matcher(locLower).find()
                        || ("remote".equalsIgnoreCase(workArr) && !cfg.remoteOnsiteConflictPattern().matcher(jdText).find());
                if (isRemote) {
                    locScore = tier.score();
                    localZone = tier.localZone();
                    directTransit = tier.directTransit();
                    transitNote = tier.transitNote();
                    matchedTier = true;
                    break;
                }
            } else if (tier.pattern() != null && tier.pattern().matcher(combined).find()) {
                if (tier.excludePattern() != null && tier.excludePattern().matcher(combined).find()) {
                    continue;
                }
                locScore = tier.score();
                localZone = tier.localZone();
                directTransit = tier.directTransit();
                transitNote = tier.transitNote();
                matchedTier = true;
                break;
            }
        }

        if (!matchedTier && cfg.fallbackCityPattern().matcher(locLower).find()) {
            locScore = cfg.fallbackCityScore();
            localZone = cfg.fallbackCityLocalZone();
            directTransit = cfg.fallbackCityDirectTransit();
            transitNote = cfg.fallbackCityNote();
        }

        return new LocationScore(resolvedLocation, locScore, localZone, directTransit, transitNote);
    }

    private static void appendPart(StringBuilder sb, String part) {
        if (part != null && !part.isEmpty()) {
            if (!sb.isEmpty()) sb.append(' ');
            sb.append(part);
        }
    }
}
