package dev.khong.workbench.domain;

/** Matched row from application tracker. */
public record TrackerMatch(int num, String company, String role, String score, String status, String url) {}
