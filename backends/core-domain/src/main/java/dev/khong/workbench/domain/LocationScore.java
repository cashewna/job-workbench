package dev.khong.workbench.domain;

import java.util.List;

/** Public-transit commute score from Rouse Hill (no driver's licence). */
public record LocationScore(
        String resolvedLocation,
        double locScore,
        boolean hills,
        boolean metroCbd,
        String transitNote
) {}
