package dev.khong.workbench.domain;

import java.util.List;

/** Complete deduplicated, sorted catalog result. */
public record CatalogResult(String generatedAt, CatalogCounts counts, List<CatalogJob> jobs) {}
