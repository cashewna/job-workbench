package dev.khong.workbench.domain;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Extracts schema.org JobPosting JSON-LD metadata or HTML page title fallback
 * with zero third-party dependencies.
 * Parity with career-ops/data/workbench/add-job-service.mjs parseGenericHtmlJob().
 */
public final class JsonLdJobParser {

    private static final Pattern LD_SCRIPT = Pattern.compile(
            "<script[^>]+type=[\"']application/ld\\+json[\"'][^>]*>([\\s\\S]*?)</script>",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern TITLE_TAG = Pattern.compile("<title[^>]*>([\\s\\S]*?)</title>", Pattern.CASE_INSENSITIVE);
    private static final Pattern HTML_TAGS = Pattern.compile("<[^>]+>");
    private static final Pattern WHITESPACE = Pattern.compile("[\\r\\n\\t]+|\\s+");
    private static final Pattern ISO_DATE = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}$");

    private JsonLdJobParser() {}

    public static JsonLdLookupResult extractFromHtml(String html) {
        String sourceHtml = html == null ? "" : html;
        Matcher m = LD_SCRIPT.matcher(sourceHtml);
        while (m.find()) {
            try {
                Object parsed = TinyJson.parse(m.group(1));
                Map<String, Object> jp = findJobPosting(parsed);
                if (jp == null) continue;

                Object empObj = jp.get("employmentType");
                String empType = (empObj instanceof List<?> list && !list.isEmpty())
                        ? cleanStr(list.getFirst())
                        : cleanStr(empObj);

                String dateRaw = jp.get("datePosted") == null ? "" : jp.get("datePosted").toString();
                String datePrefix = dateRaw.length() >= 10 ? dateRaw.substring(0, 10) : dateRaw;
                String postedDate = ISO_DATE.matcher(datePrefix).matches() ? datePrefix : "";

                String company = "";
                Object org = jp.get("hiringOrganization");
                if (org instanceof Map<?, ?> orgMap) company = cleanStr(orgMap.get("name"));
                else company = cleanStr(org);

                String rawDesc = jp.get("description") == null ? "" : jp.get("description").toString();
                String strippedDesc = cleanStr(HTML_TAGS.matcher(rawDesc).replaceAll(" "));
                String teaser = strippedDesc.length() > 280 ? strippedDesc.substring(0, 280) : strippedDesc;

                return new JsonLdLookupResult(
                        true,
                        "json-ld",
                        cleanStr(jp.get("title")),
                        company,
                        extractLocation(jp.get("jobLocation")),
                        empType,
                        postedDate,
                        teaser,
                        "",
                        ""
                );
            } catch (RuntimeException ignored) {
                // Skip malformed JSON-LD script blocks
            }
        }

        Matcher tm = TITLE_TAG.matcher(sourceHtml);
        if (tm.find()) {
            String pageTitle = cleanStr(decodeBasicHtmlEntities(tm.group(1)));
            if (!pageTitle.isEmpty()) {
                return new JsonLdLookupResult(
                        false,
                        "html-title",
                        "", "", "", "", "", "",
                        pageTitle,
                        "Structured JobPosting metadata not found; please confirm fields manually."
                );
            }
        }

        return new JsonLdLookupResult(
                false,
                null,
                "", "", "", "", "", "", "",
                "No structured job metadata found; please fill fields manually."
        );
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> findJobPosting(Object node) {
        if (node == null) return null;
        if (node instanceof List<?> list) {
            for (Object item : list) {
                Map<String, Object> found = findJobPosting(item);
                if (found != null) return found;
            }
            return null;
        }
        if (node instanceof Map<?, ?> map) {
            Object typeVal = map.get("@type");
            if (isJobPostingType(typeVal)) {
                return (Map<String, Object>) map;
            }
            Object graph = map.get("@graph");
            if (graph instanceof List<?>) {
                return findJobPosting(graph);
            }
        }
        return null;
    }

    private static boolean isJobPostingType(Object typeVal) {
        if (typeVal instanceof List<?> list) {
            for (Object item : list) {
                if ("jobposting".equalsIgnoreCase(cleanStr(item))) return true;
            }
            return false;
        }
        return "jobposting".equalsIgnoreCase(cleanStr(typeVal));
    }

    private static String extractLocation(Object jobLocation) {
        Object first = (jobLocation instanceof List<?> list && !list.isEmpty()) ? list.getFirst() : jobLocation;
        if (!(first instanceof Map<?, ?> firstMap)) {
            return cleanStr(first);
        }
        Object addrObj = firstMap.get("address") instanceof Map<?, ?> am ? am : firstMap;
        Map<?, ?> addr = (Map<?, ?>) addrObj;
        List<String> parts = new ArrayList<>(3);
        for (String key : List.of("addressLocality", "addressRegion", "addressCountry")) {
            Object p = addr.get(key);
            String val = p instanceof Map<?, ?> pm ? cleanStr(pm.get("name")) : cleanStr(p);
            if (!val.isEmpty()) parts.add(val);
        }
        return String.join(", ", parts);
    }

    private static String decodeBasicHtmlEntities(String text) {
        if (text == null || text.isEmpty()) return "";
        return text.replace("&amp;", "&")
                .replace("&AMP;", "&")
                .replace("&lt;", "<")
                .replace("&LT;", "<")
                .replace("&gt;", ">")
                .replace("&GT;", ">")
                .replace("&quot;", "\"")
                .replace("&QUOT;", "\"")
                .replace("&#39;", "'")
                .replace("&apos;", "'")
                .replace("&APOS;", "'");
    }

    private static String cleanStr(Object val) {
        if (val == null) return "";
        return WHITESPACE.matcher(val.toString()).replaceAll(" ").trim();
    }
}
