package dev.khong.workbench.domain;

/** Grounded JD fit score against cv.md, profile.yml, and dealbreakers. */
public record FitScore(double fitScore, String reason, boolean licenceRisk) {}
