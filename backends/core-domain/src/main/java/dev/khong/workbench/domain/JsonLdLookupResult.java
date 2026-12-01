package dev.khong.workbench.domain;

/** Result of parsing generic HTML JSON-LD JobPosting or fallback page title. */
public record JsonLdLookupResult(
        boolean fetched,
        String source,
        String role,
        String company,
        String location,
        String workType,
        String postedDate,
        String teaser,
        String pageTitle,
        String reason
) {}
