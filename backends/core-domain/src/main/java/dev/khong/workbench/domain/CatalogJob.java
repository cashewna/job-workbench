package dev.khong.workbench.domain;

import java.util.List;

/** Deduplicated, tracker-annotated, scored job entry in catalog responses. */
public record CatalogJob(
        String id,
        String sector,
        String company,
        String role,
        String location,
        boolean hills,
        boolean metroCbd,
        String workType,
        String salary,
        String timing,
        String posted,
        String closes,
        boolean urgent,
        boolean fresh,
        double locScore,
        double fitScore,
        boolean licenceRisk,
        double rating,
        String resumeTrack,
        String clMode,
        String note,
        String triageStatus,
        Integer trackerNum,
        String trackerStatus,
        List<JobLink> links
) {}
