package dev.khong.workbench.domain;

import java.util.List;
import java.util.Map;

/** JD intelligence / evaluation overrides attached to a job posting. */
public record JdIntel(
        String salaryLabel,
        String teaser,
        List<String> bulletPoints,
        List<String> criteria,
        String classification,
        String subclassification,
        String workArrangement,
        String locationLabel,
        String resolvedLocation,
        Double fitScore,
        Double ofertaScore,
        String jdSummary,
        boolean closed,
        Boolean licenceRisk,
        String source
) {
    public static final JdIntel EMPTY = new JdIntel(
            "", "", List.of(), List.of(), "", "", "", "", null, null, null, "", false, null, ""
    );

    public List<String> safeBulletPoints() {
        return bulletPoints == null ? List.of() : bulletPoints;
    }

    public List<String> safeCriteria() {
        return criteria == null ? List.of() : criteria;
    }

    public record Registry(
            Map<String, JdIntel> bySeekId,
            Map<String, JdIntel> byWfaId,
            Map<String, JdIntel> byLiId
    ) {}
}
