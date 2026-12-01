package dev.khong.workbench.domain;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;

class ScoringParityTest {

    private static JsonNode root;
    private static String todayIso;
    private static WorkbenchProfile parityProfile;

    @BeforeAll
    static void loadVectors() throws IOException {
        Path vectorsPath = Path.of("../../contracts/fixtures/scoring-vectors.json").normalize();
        Path profilePath = Path.of("../../contracts/fixtures/sydney-nw-profile.json").normalize();
        if (!Files.exists(vectorsPath)) {
            vectorsPath = Path.of("contracts/fixtures/scoring-vectors.json");
            profilePath = Path.of("contracts/fixtures/sydney-nw-profile.json");
        }
        ObjectMapper mapper = new ObjectMapper();
        root = mapper.readTree(Files.readString(vectorsPath));
        todayIso = root.get("todayIso").asText();
        parityProfile = ProfileLoader.loadFromFile(profilePath);
    }

    @TestFactory
    Stream<DynamicTest> urlNormalizationMatchesGoldenVectors() {
        List<DynamicTest> tests = new ArrayList<>();
        for (JsonNode tc : root.get("urlCases")) {
            String input = tc.get("input").asText();
            JsonNode exp = tc.get("expected");
            tests.add(DynamicTest.dynamicTest("url: " + input, () -> {
                NormalizedUrl actual = UrlCanonicalizer.normalizeSeekUrl(input);
                assertEquals(exp.get("url").asText(), actual.url(), "url");
                assertEquals(exp.get("portal").asText(), actual.portal(), "portal");
                assertEquals(exp.get("label").asText(), actual.label(), "label");
                String expectedSeekId = exp.get("seekId").isNull() ? null : exp.get("seekId").asText();
                assertEquals(expectedSeekId, actual.seekId(), "seekId");
            }));
        }
        return tests.stream();
    }

    @TestFactory
    Stream<DynamicTest> locationScoringMatchesGoldenVectors() {
        List<DynamicTest> tests = new ArrayList<>();
        for (JsonNode tc : root.get("locationCases")) {
            String id = tc.get("id").asText();
            String rawLoc = tc.get("rawLocation").asText();
            String role = tc.get("role").asText();
            JdIntel jdInfo = parseJdIntel(tc.get("jdInfo"));
            JsonNode exp = tc.get("expected");
            tests.add(DynamicTest.dynamicTest("loc: " + id, () -> {
                LocationScore actual = LocationScorer.score(rawLoc, role, jdInfo, parityProfile);
                assertEquals(exp.get("resolvedLocation").asText(), actual.resolvedLocation(), id + " resolvedLocation");
                assertEquals(exp.get("locScore").asDouble(), actual.locScore(), 0.0, id + " locScore");
                assertEquals(exp.get("hills").asBoolean(), actual.hills(), id + " hills");
                assertEquals(exp.get("metroCbd").asBoolean(), actual.metroCbd(), id + " metroCbd");
                assertEquals(exp.get("transitNote").asText(), actual.transitNote(), id + " transitNote");
            }));
        }
        return tests.stream();
    }

    @TestFactory
    Stream<DynamicTest> fullTriageScoringMatchesGoldenVectors() {
        List<DynamicTest> tests = new ArrayList<>();
        for (JsonNode tc : root.get("scoreCases")) {
            String id = tc.get("id").asText();
            JsonNode e = tc.get("entry");
            NormalizedUrl norm = UrlCanonicalizer.normalizeSeekUrl(e.get("url").asText());
            JobInput job = new JobInput(
                    e.get("url").asText(),
                    norm.url(),
                    textOr(e, "portal", norm.portal()),
                    norm.label(),
                    e.hasNonNull("seekId") ? e.get("seekId").asText() : norm.seekId(),
                    e.get("company").asText(),
                    e.get("role").asText(),
                    textOr(e, "location", "Sydney NSW"),
                    textOr(e, "workType", "Not specified"),
                    textOr(e, "posted", ""),
                    textOr(e, "closes", ""),
                    textOr(e, "rawMeta", ""),
                    "Todo"
            );
            JdIntel jdInfo = parseJdIntel(tc.get("jdInfo"));
            JsonNode exp = tc.get("expected");
            tests.add(DynamicTest.dynamicTest("score: " + id, () -> {
                ScoredJob actual = TriageEngine.classifyAndScore(job, todayIso, jdInfo, parityProfile);
                assertEquals(exp.get("sector").asText(), actual.sector(), id + " sector");
                assertEquals(exp.get("resolvedLocation").asText(), actual.resolvedLocation(), id + " resolvedLocation");
                assertEquals(exp.get("hills").asBoolean(), actual.hills(), id + " hills");
                assertEquals(exp.get("metroCbd").asBoolean(), actual.metroCbd(), id + " metroCbd");
                assertEquals(exp.get("locScore").asDouble(), actual.locScore(), 0.0, id + " locScore");
                assertEquals(exp.get("fitScore").asDouble(), actual.fitScore(), 0.0, id + " fitScore");
                assertEquals(exp.get("licenceRisk").asBoolean(), actual.licenceRisk(), id + " licenceRisk");
                assertEquals(exp.get("rating").asDouble(), actual.rating(), 0.0, id + " rating");
                assertEquals(exp.get("salary").asText(), actual.salary(), id + " salary");
                assertEquals(exp.get("resumeTrack").asText(), actual.resumeTrack(), id + " resumeTrack");
                assertEquals(exp.get("clMode").asText(), actual.clMode(), id + " clMode");
                assertEquals(exp.get("timing").asText(), actual.timing(), id + " timing");
                assertEquals(exp.get("urgent").asBoolean(), actual.urgent(), id + " urgent");
                assertEquals(exp.get("fresh").asBoolean(), actual.fresh(), id + " fresh");
                assertEquals(exp.get("note").asText(), actual.note(), id + " note");
            }));
        }
        return tests.stream();
    }

    @Test
    void catalogBuildDeduplicationSortingAndCountsMatchGoldenVector() {
        JsonNode cc = root.get("catalogCase");
        String pipelineMd = cc.get("pipelineMd").asText();
        String trackerMd = cc.get("trackerMd").asText();
        JdIntelRegistry registry = parseRegistry(cc.get("jdIntel"));

        CatalogResult actual = TriageEngine.buildJobsCatalogFromMarkdown(pipelineMd, trackerMd, todayIso, registry, parityProfile);
        JsonNode exp = cc.get("expected");
        JsonNode expCounts = exp.get("counts");

        assertNotNull(actual);
        assertEquals(expCounts.get("total").asInt(), actual.counts().total(), "total");
        assertEquals(expCounts.get("fresh").asInt(), actual.counts().fresh(), "fresh");
        assertEquals(expCounts.get("tech").asInt(), actual.counts().tech(), "tech");
        assertEquals(expCounts.get("officeAdmin").asInt(), actual.counts().officeAdmin(), "officeAdmin");
        assertEquals(expCounts.get("retail").asInt(), actual.counts().retail(), "retail");
        assertEquals(expCounts.get("hills").asInt(), actual.counts().hills(), "hills");
        assertEquals(expCounts.get("metroCbd").asInt(), actual.counts().metroCbd(), "metroCbd");
        assertEquals(expCounts.get("urgent").asInt(), actual.counts().urgent(), "urgent");

        JsonNode expJobs = exp.get("jobs");
        assertEquals(expJobs.size(), actual.jobs().size(), "jobs size");

        for (int i = 0; i < expJobs.size(); i++) {
            JsonNode ej = expJobs.get(i);
            CatalogJob aj = actual.jobs().get(i);
            String prefix = "job[" + i + "](" + ej.get("id").asText() + ") ";
            assertEquals(ej.get("id").asText(), aj.id(), prefix + "id");
            assertEquals(ej.get("sector").asText(), aj.sector(), prefix + "sector");
            assertEquals(ej.get("company").asText(), aj.company(), prefix + "company");
            assertEquals(ej.get("role").asText(), aj.role(), prefix + "role");
            assertEquals(ej.get("location").asText(), aj.location(), prefix + "location");
            assertEquals(ej.get("hills").asBoolean(), aj.hills(), prefix + "hills");
            assertEquals(ej.get("metroCbd").asBoolean(), aj.metroCbd(), prefix + "metroCbd");
            assertEquals(ej.get("workType").asText(), aj.workType(), prefix + "workType");
            assertEquals(ej.get("salary").asText(), aj.salary(), prefix + "salary");
            assertEquals(ej.get("timing").asText(), aj.timing(), prefix + "timing");
            assertEquals(ej.get("posted").asText(), aj.posted(), prefix + "posted");
            assertEquals(ej.get("closes").asText(), aj.closes(), prefix + "closes");
            assertEquals(ej.get("urgent").asBoolean(), aj.urgent(), prefix + "urgent");
            assertEquals(ej.get("fresh").asBoolean(), aj.fresh(), prefix + "fresh");
            assertEquals(ej.get("locScore").asDouble(), aj.locScore(), 0.0, prefix + "locScore");
            assertEquals(ej.get("fitScore").asDouble(), aj.fitScore(), 0.0, prefix + "fitScore");
            assertEquals(ej.get("licenceRisk").asBoolean(), aj.licenceRisk(), prefix + "licenceRisk");
            assertEquals(ej.get("rating").asDouble(), aj.rating(), 0.0, prefix + "rating");
            assertEquals(ej.get("resumeTrack").asText(), aj.resumeTrack(), prefix + "resumeTrack");
            assertEquals(ej.get("clMode").asText(), aj.clMode(), prefix + "clMode");
            assertEquals(ej.get("note").asText(), aj.note(), prefix + "note");
            Integer expTrackerNum = ej.get("trackerNum").isNull() ? null : ej.get("trackerNum").asInt();
            String expTrackerStatus = ej.get("trackerStatus").isNull() ? null : ej.get("trackerStatus").asText();
            assertEquals(expTrackerNum, aj.trackerNum(), prefix + "trackerNum");
            assertEquals(expTrackerStatus, aj.trackerStatus(), prefix + "trackerStatus");

            JsonNode expLinks = ej.get("links");
            assertEquals(expLinks.size(), aj.links().size(), prefix + "links.size");
            for (int l = 0; l < expLinks.size(); l++) {
                JsonNode el = expLinks.get(l);
                JobLink al = aj.links().get(l);
                assertEquals(el.get("label").asText(), al.label(), prefix + "link[" + l + "].label");
                assertEquals(el.get("portal").asText(), al.portal(), prefix + "link[" + l + "].portal");
                assertEquals(el.get("url").asText(), al.url(), prefix + "link[" + l + "].url");
            }
        }
    }

    private static JdIntelRegistry parseRegistry(JsonNode node) {
        if (node == null || node.isNull()) return JdIntelRegistry.EMPTY;
        return new JdIntelRegistry(
                parseIntelMap(node.get("bySeekId")),
                parseIntelMap(node.get("byWfaId")),
                parseIntelMap(node.get("byLiId"))
        );
    }

    private static Map<String, JdIntel> parseIntelMap(JsonNode obj) {
        Map<String, JdIntel> map = new HashMap<>();
        if (obj == null || !obj.isObject()) return map;
        obj.fields().forEachRemaining(e -> map.put(e.getKey(), parseJdIntel(e.getValue())));
        return map;
    }

    private static JdIntel parseJdIntel(JsonNode node) {
        if (node == null || node.isNull() || node.isEmpty()) return null;
        List<String> bullets = new ArrayList<>();
        if (node.has("bulletPoints") && node.get("bulletPoints").isArray()) {
            for (JsonNode b : node.get("bulletPoints")) bullets.add(b.asText());
        }
        List<String> criteria = new ArrayList<>();
        if (node.has("criteria") && node.get("criteria").isArray()) {
            for (JsonNode c : node.get("criteria")) criteria.add(c.asText());
        }
        return new JdIntel(
                textOr(node, "salaryLabel", ""),
                textOr(node, "teaser", ""),
                bullets,
                criteria,
                textOr(node, "classification", ""),
                textOr(node, "subclassification", ""),
                textOr(node, "workArrangement", ""),
                textOr(node, "locationLabel", ""),
                node.hasNonNull("resolvedLocation") ? node.get("resolvedLocation").asText() : null,
                node.hasNonNull("fitScore") ? node.get("fitScore").asDouble() : null,
                node.hasNonNull("ofertaScore") ? node.get("ofertaScore").asDouble() : null,
                textOr(node, "jdSummary", ""),
                node.has("closed") && node.get("closed").asBoolean(false),
                node.hasNonNull("licenceRisk") ? node.get("licenceRisk").asBoolean() : null,
                textOr(node, "source", "")
        );
    }

    private static String textOr(JsonNode node, String field, String fallback) {
        return node.hasNonNull(field) ? node.get(field).asText() : fallback;
    }
}
