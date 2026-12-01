package dev.khong.workbench.domain;

import java.util.List;

/** Workforce Australia job-search report over a date period. */
public record EffortReport(
        String from,
        String to,
        String generatedOn,
        int total,
        int withEvidence,
        int missingEvidence,
        List<EffortRow> rows
) {}
