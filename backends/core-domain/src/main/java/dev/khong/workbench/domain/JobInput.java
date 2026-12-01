package dev.khong.workbench.domain;

/** Raw normalized job input (from pipeline line or DB row) prior to triage scoring. */
public record JobInput(
        String rawUrl,
        String url,
        String portal,
        String linkLabel,
        String seekId,
        String company,
        String role,
        String location,
        String workType,
        String posted,
        String closes,
        String rawMeta,
        String triageStatus
) {}
