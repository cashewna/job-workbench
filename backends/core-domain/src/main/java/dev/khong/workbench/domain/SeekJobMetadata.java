package dev.khong.workbench.domain;

import java.util.List;

/** Normalized SEEK v5 API job record metadata. */
public record SeekJobMetadata(
        String seekId,
        String title,
        String role,
        String company,
        String location,
        String workType,
        String postedDate,
        String salaryLabel,
        String teaser,
        List<String> bulletPoints,
        String classification,
        String subclassification,
        String workArrangement
) {}
