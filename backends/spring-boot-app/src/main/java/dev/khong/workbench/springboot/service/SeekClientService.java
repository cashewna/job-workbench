package dev.khong.workbench.springboot.service;

import dev.khong.workbench.domain.JsonLdJobParser;
import dev.khong.workbench.domain.JsonLdLookupResult;
import dev.khong.workbench.domain.NormalizedUrl;
import dev.khong.workbench.domain.SeekApiMapper;
import dev.khong.workbench.domain.SeekJobMetadata;
import dev.khong.workbench.domain.UrlCanonicalizer;
import dev.khong.workbench.springboot.WorkbenchProperties;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.LookupJobResponse;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.List;
import java.util.Map;

@Service
public class SeekClientService {

    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};

    private final RestClient restClient;
    private final WorkbenchProperties props;
    private final ObjectMapper json;

    public SeekClientService(WorkbenchProperties props, ObjectMapper json) {
        this.props = props;
        this.json = json;
        HttpClient jdkClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
        this.restClient = RestClient.builder()
                .requestFactory(new org.springframework.http.client.JdkClientHttpRequestFactory(jdkClient))
                .build();
    }

    @SuppressWarnings("unchecked")
    public LookupJobResponse lookup(String rawUrl) {
        NormalizedUrl norm = UrlCanonicalizer.normalizeSeekUrl(rawUrl);
        if (norm.seekId() != null) {
            try {
                String uri = props.getSeekBaseUrl() + "?siteKey=AU-Main&jobId=" + norm.seekId();
                String rawJson = restClient.get().uri(uri).retrieve().body(String.class);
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
            String html = restClient.get()
                    .uri(norm.url())
                    .header("Accept", "text/html,application/xhtml+xml")
                    .retrieve()
                    .body(String.class);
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
    public List<Map<String, Object>> fetchSearchItems(int sinceDays) {
        String uri = props.getSeekBaseUrl() + "?siteKey=AU-Main&where=Sydney+NSW&daterange=" + sinceDays + "&page=1&pageSize=22";
        String rawJson = restClient.get().uri(uri).retrieve().body(String.class);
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

    private static LookupJobResponse emptyLookup(String canonicalUrl, String portal, String externalId, String reason) {
        return new LookupJobResponse(
                false, null, reason, canonicalUrl, portal, externalId,
                "", "", "", "", "", "", "", List.of(), "", "", "", ""
        );
    }
}
