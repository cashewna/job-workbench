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
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

@ApplicationScoped
public class SeekClientService {

    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};
    private static final List<String> SEEK_SEARCH_KEYWORDS = List.of(
            "graduate software engineer",
            "junior software developer",
            "software engineer intern",
            "technology graduate",
            "IT support",
            "helpdesk",
            "technical support",
            "service desk analyst",
            "desktop support",
            "junior devops",
            "office administrator",
            "retail assistant"
    );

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
        String base = config.seekBaseUrl();
        String sep = base.contains("?") ? "&" : "?";
        List<Future<List<Map<String, Object>>>> futures;
        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Callable<List<Map<String, Object>>>> tasks = new ArrayList<>(SEEK_SEARCH_KEYWORDS.size());
            for (String keyword : SEEK_SEARCH_KEYWORDS) {
                String uri = base + sep
                        + "siteKey=AU-Main"
                        + "&where=" + encodeQueryValue("Sydney NSW")
                        + "&keywords=" + encodeQueryValue(keyword)
                        + "&daterange=" + sinceDays
                        + "&page=1&pageSize=50";
                tasks.add(() -> fetchSingleSearchPage(uri));
            }
            futures = executor.invokeAll(tasks);
        }

        List<Map<String, Object>> merged = new ArrayList<>();
        Set<String> seenIds = new HashSet<>();
        int successCount = 0;
        Throwable firstError = null;
        Throwable timeoutError = null;

        for (Future<List<Map<String, Object>>> future : futures) {
            try {
                List<Map<String, Object>> items = future.get();
                successCount += 1;
                for (Map<String, Object> item : items) {
                    Object rawId = item.get("id");
                    String idKey = rawId == null ? "" : String.valueOf(rawId).trim();
                    if (!idKey.isEmpty() && !seenIds.add(idKey)) {
                        continue;
                    }
                    merged.add(item);
                }
            } catch (ExecutionException ex) {
                Throwable cause = ex.getCause() != null ? ex.getCause() : ex;
                if (firstError == null) firstError = cause;
                if (timeoutError == null && hasHttpTimeout(cause)) timeoutError = cause;
            }
        }

        if (successCount == 0) {
            Throwable chosen = timeoutError != null ? timeoutError : firstError;
            if (chosen instanceof IOException ioEx) throw ioEx;
            if (chosen instanceof InterruptedException intEx) throw intEx;
            if (chosen instanceof RuntimeException runtimeEx) throw runtimeEx;
            throw new IOException(chosen != null ? chosen.getMessage() : "SEEK search failed", chosen);
        }

        return merged;
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> fetchSingleSearchPage(String uri) throws IOException, InterruptedException {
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

    private static String encodeQueryValue(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private static boolean hasHttpTimeout(Throwable ex) {
        for (Throwable cur = ex; cur != null; cur = cur.getCause()) {
            if (cur instanceof HttpTimeoutException) return true;
        }
        return false;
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
