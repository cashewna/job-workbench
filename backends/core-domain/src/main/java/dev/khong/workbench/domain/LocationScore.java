package dev.khong.workbench.domain;

import java.util.List;

/** Profile-driven public-transit commute score result. */
public record LocationScore(
        String resolvedLocation,
        double locScore,
        boolean hills,
        boolean metroCbd,
        String transitNote
) {}
