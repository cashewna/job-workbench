package dev.khong.workbench.domain;

import java.util.List;

/** One submitted job-search row in a Workforce Australia Effort report. */
public record EffortRow(
        int num,
        String date,
        String dateBasis,
        String company,
        String role,
        String status,
        String via,
        String reference,
        String url,
        List<String> evidenceFiles
) {}
