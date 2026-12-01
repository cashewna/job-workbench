package dev.khong.workbench.domain;

import java.util.Map;

/** Multi-key index over tracker applications for matching catalog jobs. */
public record TrackerIndex(
        Map<String, TrackerMatch> byUrl,
        Map<String, TrackerMatch> bySeekId,
        Map<String, TrackerMatch> byWfaId,
        Map<String, TrackerMatch> byCompanyRole
) {
    public static final TrackerIndex EMPTY = new TrackerIndex(Map.of(), Map.of(), Map.of(), Map.of());
}
