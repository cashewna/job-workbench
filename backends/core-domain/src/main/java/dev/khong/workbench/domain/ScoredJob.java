package dev.khong.workbench.domain;

/** Per-job computed triage scoring result. */
public record ScoredJob(
        String sector,
        String resolvedLocation,
        boolean hills,
        boolean metroCbd,
        double locScore,
        double fitScore,
        boolean licenceRisk,
        double rating,
        String salary,
        String resumeTrack,
        String clMode,
        String timing,
        boolean urgent,
        boolean fresh,
        String note
) {}
