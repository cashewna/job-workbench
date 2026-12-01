package dev.khong.workbench.domain;

/** Summary pill counters for a catalog snapshot. */
public record CatalogCounts(
        int total,
        int fresh,
        int tech,
        int officeAdmin,
        int retail,
        int other,
        int hills,
        int metroCbd,
        int urgent
) {}
