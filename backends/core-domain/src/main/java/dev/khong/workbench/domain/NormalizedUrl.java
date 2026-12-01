package dev.khong.workbench.domain;

import java.util.List;
import java.util.Map;

/** Canonicalized job URL and classified portal metadata. */
public record NormalizedUrl(String url, String portal, String label, String seekId) {}
