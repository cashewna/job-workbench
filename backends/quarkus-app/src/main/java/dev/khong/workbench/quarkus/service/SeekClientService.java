package dev.khong.workbench.quarkus.service;

import dev.khong.workbench.domain.JsonLdJobParser;
import dev.khong.workbench.domain.JsonLdLookupResult;
import dev.khong.workbench.domain.NormalizedUrl;
import dev.khong.workbench.domain.SeekApiMapper;
import dev.khong.workbench.domain.SeekJobMetadata;
import dev.khong.workbench.domain.UrlCanonicalizer;
import dev.khong.workbench.quarkus.WorkbenchConfig;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.LookupJobResponse;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;

@ApplicationScoped
public class SeekClientService {

    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};

    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    @Inject
    WorkbenchConfig config;

    @Inject
    ObjectMapper json;

    @SuppressWarnings("unchecked")
    public LookupJobResponse lookup(String rawUrl) {
        NormalizedUrl norm = UrlCanonicalizer.normalizeSeekUrl(rawUrl);
        if (norm.seekId() != null) {
            try {
                String uri = config.seekBaseUrl() + "?siteKey=AU-Main&jobId=" + norm.seekId();
                String rawJson = getText(uri, "application/json");
                Map<String, Object> body = rawJson == null ? Map.of() : json.readValue(rawJson, MAP_TYPE);
                Object dataObj = body.get("data");
                Map<String, Object> first = (dataObj instanceof List<?> list && !list.isEmpty() && list.getFirst() instanceof Map<?, ?> m)
                        ? (Map<String, Object>) m
                        : null;
                if (first == null) {
                    return emptyLookup(norm.url(), norm.portal(), norm.seekId(), "No SEEK listing found for jobId");
                }
                SeekJobMetadata mapped = SeekApiMapper.fromMap(first, norm.seekId());
                return new LookupJobResponse(
                        true,
                        "seek-v5-api",
                        null,
                        norm.url(),
                        norm.portal(),
                        norm.seekId(),
                        mapped.role(),
                        mapped.company(),
                        mapped.location(),
                        mapped.workType(),
                        mapped.postedDate(),
                        mapped.salaryLabel(),
                        mapped.teaser(),
                        mapped.bulletPoints(),
                        mapped.classification(),
                        mapped.subclassification(),
                        mapped.workArrangement(),
                        ""
                );
            } catch (Exception ex) {
                return emptyLookup(norm.url(), norm.portal(), norm.seekId(), "SEEK lookup failed: " + ex.getMessage());
            }
        }

        try {
            String html = getText(norm.url(), "text/html,application/xhtml+xml");
            JsonLdLookupResult parsed = JsonLdJobParser.extractFromHtml(html == null ? "" : html);
            return new LookupJobResponse(
                    parsed.fetched(),
                    parsed.source(),
                    (parsed.reason() == null || parsed.reason().isEmpty()) ? null : parsed.reason(),
                    norm.url(),
                    norm.portal(),
                    null,
                    parsed.role(),
                    parsed.company(),
                    parsed.location(),
                    parsed.workType(),
                    parsed.postedDate(),
                    "",
                    parsed.teaser(),
                    List.of(),
                    "",
                    "",
                    "",
                    parsed.pageTitle()
            );
        } catch (Exception ex) {
            return emptyLookup(norm.url(), norm.portal(), null, "Page lookup failed: " + ex.getMessage());
        }
    }

    @SuppressWarnings("unchecked")
    public List<Map<String, Object>> fetchSearchItems(int sinceDays) throws IOException, InterruptedException {
        String uri = config.seekBaseUrl() + "?siteKey=AU-Main&where=Sydney+NSW&daterange=" + sinceDays + "&page=1&pageSize=22";
        String rawJson = getText(uri, "application/json");
        Map<String, Object> body = rawJson == null ? Map.of() : json.readValue(rawJson, MAP_TYPE);
        Object dataObj = body.get("data");
        if (dataObj instanceof List<?> list) {
            return list.stream()
                    .filter(Map.class::isInstance)
                    .map(o -> (Map<String, Object>) o)
                    .toList();
        }
        return List.of();
    }

    private String getText(String uri, String accept) throws IOException, InterruptedException {
        HttpRequest req = HttpRequest.newBuilder(URI.create(uri))
                .timeout(Duration.ofSeconds(15))
                .header("Accept", accept)
                .GET()
                .build();
        HttpResponse<String> resp = http.send(req, HttpResponse.BodyHandlers.ofString());
        if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
            throw new IOException("Upstream HTTP " + resp.statusCode());
        }
        return resp.body();
    }

    private static LookupJobResponse emptyLookup(String canonicalUrl, String portal, String externalId, String reason) {
        return new LookupJobResponse(
                false, null, reason, canonicalUrl, portal, externalId,
                "", "", "", "", "", "", "", List.of(), "", "", "", ""
        );
    }
}
