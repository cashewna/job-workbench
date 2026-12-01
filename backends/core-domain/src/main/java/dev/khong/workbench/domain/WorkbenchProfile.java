package dev.khong.workbench.domain;

import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Strongly typed, pre-compiled workbench profile parsed once at startup from
 * WORKBENCH_PROFILE_DIR/profile.json (or built-in generic example profile).
 */
public record WorkbenchProfile(
        String profileId,
        CandidateInfo candidate,
        CompiledLocation location,
        FitProfile fit,
        List<ResumeDef> resumes,
        ReportPreset reportPreset,
        PortalConfig portal,
        Map<String, QuickApplyTemplate> quickApplyTemplates
) {

    public record CandidateInfo(
            String fullName,
            String firstName,
            String lastName,
            String email,
            String phone,
            String location,
            String shortLocation,
            String portfolioUrl,
            String github,
            String visaStatus
    ) {
        public String formattedContact() {
            StringBuilder sb = new StringBuilder();
            if (shortLocation != null && !shortLocation.isBlank()) sb.append(shortLocation.trim());
            if (email != null && !email.isBlank()) {
                if (!sb.isEmpty()) sb.append(" · ");
                sb.append(email.trim());
            }
            return sb.toString();
        }
    }

    public record SuburbHint(Pattern pattern, String resolved) {}

    public record LocationTier(
            String kind,
            double score,
            boolean localZone,
            boolean directTransit,
            String transitNote,
            Pattern pattern,
            Pattern excludePattern
    ) {}

    public record CompiledLocation(
            String defaultLocation,
            String homeLabel,
            String metroLabel,
            Pattern genericCityPattern,
            String remoteResolvedLabel,
            Pattern remoteWorkPattern,
            Pattern remoteOnsiteConflictPattern,
            List<SuburbHint> genericSuburbHints,
            List<LocationTier> tiers,
            Pattern fallbackCityPattern,
            double fallbackCityScore,
            boolean fallbackCityLocalZone,
            boolean fallbackCityDirectTransit,
            String fallbackCityNote,
            double defaultScore
    ) {}

    public record FitSummaryNotes(
            String retail,
            String officeAdmin,
            String itSupport,
            String tech
    ) {}

    public record FitProfile(FitSummaryNotes summaryNotes) {}

    public record ResumeDef(String key, String file, String subtitle) {}

    public record ReportPreset(
            String name,
            String documentTitlePrefix,
            String heading,
            String footerLabel,
            int maxBytes,
            String localeRegion
    ) {}

    public record PortalConfig(String defaultPortal, String seekSiteKey, String seekWhere) {}

    public record QuickApplyTemplate(List<String> paragraphs, String pitch, String signOff) {}

    public record ProfileOverrides(
            String candidateName,
            String candidateContact,
            String homeLabel,
            String metroLabel,
            String reportHeading,
            String reportFooter,
            String updatedAt
    ) {
        public static final ProfileOverrides EMPTY = new ProfileOverrides(null, null, null, null, null, null, null);
    }
}
