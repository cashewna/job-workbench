package dev.khong.workbench.domain;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class SeekAndJsonLdMapperTest {

    @Test
    void mapsSeekApiRecordWithAdvertiserFallbackAndWorkArrangementData() {
        Map<String, Object> item = Map.ofEntries(
                Map.entry("id", 96128691),
                Map.entry("title", "  Graduate Software Engineer\n"),
                Map.entry("advertiser", Map.of("description", "Acme Tech")),
                Map.entry("locations", List.of(Map.of("label", "North Sydney, NSW"))),
                Map.entry("workTypes", List.of("Full time")),
                Map.entry("listingDate", "2026-11-29T04:15:00Z"),
                Map.entry("salaryLabel", "$75k - $85k + super"),
                Map.entry("teaser", "Great grad program\twith mentoring"),
                Map.entry("bulletPoints", List.of("Java 25", "TypeScript")),
                Map.entry("classifications", List.of(Map.of(
                        "classification", Map.of("description", "Information & Communication Technology"),
                        "subclassification", Map.of("description", "Developers/Programmers")
                ))),
                Map.entry("workArrangements", Map.of(
                        "data", List.of(Map.of("label", Map.of("text", "Hybrid")))
                ))
        );

        SeekJobMetadata mapped = SeekApiMapper.fromMap(item, "96128691");
        assertEquals("96128691", mapped.seekId());
        assertEquals("Graduate Software Engineer", mapped.role());
        assertEquals("Acme Tech", mapped.company());
        assertEquals("North Sydney, NSW", mapped.location());
        assertEquals("Full time", mapped.workType());
        assertEquals("2026-11-29", mapped.postedDate());
        assertEquals("$75k - $85k + super", mapped.salaryLabel());
        assertEquals("Great grad program with mentoring", mapped.teaser());
        assertEquals(List.of("Java 25", "TypeScript"), mapped.bulletPoints());
        assertEquals("Information & Communication Technology", mapped.classification());
        assertEquals("Developers/Programmers", mapped.subclassification());
        assertEquals("Hybrid", mapped.workArrangement());
    }

    @Test
    void extractsJobPostingFromJsonLdGraphAndDecodesHtmlEntities() {
        String longDesc = "<p>Join our <strong>engineering</strong> team in Sydney. </p>"
                + "A".repeat(320);
        String html = """
                <html>
                  <head>
                    <title>Junior Developer - Acme &amp; Co</title>
                    <script type="application/ld+json">{ bad json </script>
                    <script type="application/ld+json">
                    {
                      "@context": "https://schema.org",
                      "@graph": [
                        { "@type": "WebSite", "name": "Careers" },
                        {
                          "@type": ["Thing", "JobPosting"],
                          "title": "Junior Developer",
                          "hiringOrganization": { "name": "Acme Corp" },
                          "jobLocation": {
                            "address": {
                              "addressLocality": "Macquarie Park",
                              "addressRegion": "NSW",
                              "addressCountry": "AU"
                            }
                          },
                          "employmentType": ["FULL_TIME", "CONTRACTOR"],
                          "datePosted": "2026-11-28T10:00:00Z",
                          "description": "%s"
                        }
                      ]
                    }
                    </script>
                  </head>
                </html>
                """.formatted(longDesc);

        JsonLdLookupResult res = JsonLdJobParser.extractFromHtml(html);
        assertTrue(res.fetched());
        assertEquals("json-ld", res.source());
        assertEquals("Junior Developer", res.role());
        assertEquals("Acme Corp", res.company());
        assertEquals("Macquarie Park, NSW, AU", res.location());
        assertEquals("FULL_TIME", res.workType());
        assertEquals("2026-11-28", res.postedDate());
        assertFalse(res.teaser().contains("<p>"));
        assertTrue(res.teaser().length() <= 280);
    }

    @Test
    void fallsBackToHtmlTitleWhenNoJobPostingJsonLdPresent() {
        String html = "<html><head><title>Careers &amp; Roles &#39;26</title></head><body>Hi</body></html>";
        JsonLdLookupResult res = JsonLdJobParser.extractFromHtml(html);
        assertFalse(res.fetched());
        assertEquals("html-title", res.source());
        assertEquals("Careers & Roles '26", res.pageTitle());
    }
}
