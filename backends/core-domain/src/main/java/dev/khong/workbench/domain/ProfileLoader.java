package dev.khong.workbench.domain;

import dev.khong.workbench.domain.WorkbenchProfile.*;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Loads WORKBENCH_PROFILE_DIR/profile.json (with generic built-in example fallback)
 * and compiles all regex patterns once at startup.
 */
public final class ProfileLoader {

    private static final String DEFAULT_EXAMPLE_JSON = """
            {
              "schemaVersion": 1,
              "profileId": "example",
              "candidate": {
                "fullName": "Alex Rivera",
                "firstName": "Alex",
                "lastName": "Rivera",
                "email": "alex@example.com",
                "phone": "555-0148",
                "location": "Metro City, Example State",
                "shortLocation": "Metro City",
                "portfolioUrl": "https://example.com/portfolio",
                "github": "https://github.com/example-candidate",
                "visaStatus": "Authorized to work without sponsorship"
              },
              "location": {
                "defaultLocation": "Metro City",
                "homeLabel": "Local Zone",
                "metroLabel": "Direct Transit",
                "genericCityPattern": "^(?:metro city(?:,\\\\s*example state)?(?:\\\\s*\\\\(hybrid\\\\))?)$",
                "remoteResolvedLabel": "Remote (Metro City)",
                "remoteWorkPattern": "\\\\bremote\\\\b",
                "remoteOnsiteConflictPattern": "\\\\b5 days\\\\b",
                "genericSuburbHints": [
                  { "pattern": "\\\\b(?:central district|downtown|civic center)\\\\b", "resolved": "Central District, Metro City" },
                  { "pattern": "\\\\btech park\\\\b", "resolved": "Tech Park, Metro City" },
                  { "pattern": "\\\\bharborfront\\\\b", "resolved": "Harborfront, Metro City" },
                  { "pattern": "\\\\bnorthside\\\\b", "resolved": "Northside, Metro City" }
                ],
                "tiers": [
                  { "kind": "regex", "score": 5.0, "localZone": true, "directTransit": true, "transitNote": "Direct Light Rail home corridor (0 transfers)", "pattern": "\\\\b(northside|tech park|innovation hub|greenway)\\\\b" },
                  { "kind": "regex", "score": 4.7, "localZone": false, "directTransit": true, "transitNote": "Direct Downtown Rail (~25m)", "pattern": "\\\\b(central district|downtown|civic center|harborfront)\\\\b" },
                  { "kind": "remote", "score": 4.6, "localZone": false, "directTransit": false, "transitNote": "Remote (no commute)" },
                  { "kind": "regex", "score": 4.3, "localZone": false, "directTransit": true, "transitNote": "Single-transfer regional rail (~35-45m)", "pattern": "\\\\b(westgate|midtown|riverside|oakwood)\\\\b" },
                  { "kind": "regex", "score": 4.2, "localZone": true, "directTransit": false, "transitNote": "Local bus corridor (no rail station)", "pattern": "\\\\b(local zone|hillview|ridgecrest)\\\\b" },
                  { "kind": "regex", "score": 3.5, "localZone": false, "directTransit": false, "transitNote": "Multi-transfer suburban bus (~60m)", "pattern": "\\\\b(southbay|eastside|airport industrial)\\\\b" },
                  { "kind": "regex", "score": 2.4, "localZone": false, "directTransit": false, "transitNote": "Car-dependent outer industrial zone (~80m+)", "pattern": "\\\\b(outer logistics park|far west depot)\\\\b" }
                ],
                "fallbackCityPattern": "\\\\bmetro city\\\\b",
                "fallbackCityScore": 4.2,
                "fallbackCityLocalZone": false,
                "fallbackCityDirectTransit": true,
                "fallbackCityNote": "Metro City (central transit assumed)",
                "defaultScore": 4.0
              },
              "fit": {
                "summaryNotes": {
                  "retail": "Matches customer-facing retail sales, POS, and store operations experience",
                  "officeAdmin": "Matches client triage, structured records, and administrative support",
                  "itSupport": "Matches cross-OS troubleshooting, ticketing workflows, and Linux/network basics",
                  "tech": "Matches software engineering, backend APIs, databases, and systems portfolio"
                }
              },
              "resumes": [
                { "key": "Tech", "file": "Resume_Tech.pdf", "subtitle": "Software Engineering / DevOps / Systems" },
                { "key": "IT Support", "file": "Resume_IT_Support.pdf", "subtitle": "Service Desk / Level 1 Support / Helpdesk" },
                { "key": "Retail & Admin", "file": "Resume_Retail_Admin.pdf", "subtitle": "Retail Sales / Office Administration" }
              ],
              "reportPreset": {
                "name": "generic",
                "documentTitlePrefix": "Job Search Activity Log",
                "heading": "Job Search Activity & Evidence Report",
                "footerLabel": "Job Search Activity Evidence",
                "maxBytes": 3145728,
                "localeRegion": "US"
              },
              "portal": {
                "defaultPortal": "SEEK",
                "seekSiteKey": "AU-Main",
                "seekWhere": "All Sydney NSW"
              },
              "quickApply": {
                "templates": {
                  "Tech": {
                    "paragraphs": [
                      "I'm writing to apply for the {{role}}{{locationNote}} position at {{companyPhrase}}. As a software engineer based in {{shortLocation}}, I focus on building reliable backend APIs, explicit state machines, and well-tested database-backed applications.",
                      "My recent engineering projects emphasize automated verification across full-stack TypeScript, Java, and Rust services alongside containerised Linux deployments and clear technical documentation.",
                      "Thank you for considering my application. I welcome the opportunity to discuss how I can contribute to {{companyPhrase}}."
                    ],
                    "pitch": "I'm applying for {{role}}{{locationPhrase}} at {{companyPhrase}}, bringing backend and full-stack software engineering experience across TypeScript, Java, Rust, SQL databases, and Linux deployments.",
                    "signOff": "Yours faithfully,"
                  },
                  "IT Support": {
                    "paragraphs": [
                      "I'm writing to apply for the {{role}}{{locationNote}} role with {{companyPhrase}}. Based in {{shortLocation}}, I combine methodical root-cause technical troubleshooting with patient customer-facing communication.",
                      "I have hands-on experience reproducing defects across Windows, macOS, and Linux environments, managing service-desk ticket queues with clear SLA tracking, and documenting step-by-step fixes for non-technical users.",
                      "I'd welcome the chance to bring reliable incident triage and clear user support to {{companyPhrase}}."
                    ],
                    "pitch": "I'm applying for the {{role}} role{{locationPhrase}} at {{companyPhrase}}, combining cross-OS technical troubleshooting across Windows, macOS, and Linux with structured service-desk communication.",
                    "signOff": "Yours faithfully,"
                  },
                  "Office Admin": {
                    "paragraphs": [
                      "I'm writing to express my interest in the {{role}}{{locationNote}} opportunity with {{companyPhrase}}. Based in {{shortLocation}}, I bring strong habits in structured record-keeping, customer enquiry resolution, and accurate documentation.",
                      "Across previous customer operations and coordination roles, I have managed day-to-day enquiries end-to-end, maintained inventory and database records, and supported teammates with clear standard procedures.",
                      "Thank you for your time and consideration. I look forward to speaking further about how I can support {{companyPhrase}}."
                    ],
                    "pitch": "I'm based in {{shortLocation}} with strong experience in structured record-keeping, customer enquiry handling, and team coordination, and would love to support {{role}} at {{companyPhrase}}.",
                    "signOff": "Yours sincerely,"
                  },
                  "Retail": {
                    "paragraphs": [
                      "I'm writing to apply for the {{role}}{{locationNote}} position at {{companyPhrase}}. Based in {{shortLocation}}, I enjoy helping customers find the right product while keeping daily store operations organised and reliable.",
                      "Through prior customer-facing retail and service roles, I handled POS transactions accurately during busy periods, resolved enquiries and returns calmly, and kept stock presentation up to standard.",
                      "Thank you for considering my application. I'd welcome the opportunity to contribute to {{companyPhrase}} and discuss my availability."
                    ],
                    "pitch": "I'm based in {{shortLocation}} with customer-facing retail sales and operations experience, bringing calm floor service, accurate POS handling, and dependable stock support to {{role}}{{locationPhrase}} at {{companyPhrase}}.",
                    "signOff": "Yours sincerely,"
                  }
                }
              }
            }
            """;

    private static final WorkbenchProfile DEFAULT_EXAMPLE = parseJson(DEFAULT_EXAMPLE_JSON);

    private ProfileLoader() {}

    public static WorkbenchProfile defaultExample() {
        return DEFAULT_EXAMPLE;
    }

    public static WorkbenchProfile load(Path profileDir) {
        if (profileDir == null) return DEFAULT_EXAMPLE;
        Path file = profileDir.resolve("profile.json");
        if (!Files.isRegularFile(file)) return DEFAULT_EXAMPLE;
        return loadFromFile(file);
    }

    public static WorkbenchProfile loadFromFile(Path jsonFile) {
        try {
            String raw = Files.readString(jsonFile, StandardCharsets.UTF_8);
            return parseJson(raw);
        } catch (IOException e) {
            throw new IllegalStateException("Failed to read profile.json: " + jsonFile, e);
        }
    }

    public static WorkbenchProfile parseJson(String json) {
        Map<String, Object> root = MiniJson.parseObject(json);
        String profileId = str(root, "profileId", "example");

        Map<String, Object> candMap = obj(root, "candidate");
        CandidateInfo candidate = new CandidateInfo(
                str(candMap, "fullName", "Alex Rivera"),
                str(candMap, "firstName", "Alex"),
                str(candMap, "lastName", "Rivera"),
                str(candMap, "email", "alex@example.com"),
                str(candMap, "phone", ""),
                str(candMap, "location", "Metro City"),
                str(candMap, "shortLocation", "Metro City"),
                str(candMap, "portfolioUrl", ""),
                str(candMap, "github", ""),
                str(candMap, "visaStatus", "")
        );

        Map<String, Object> locMap = obj(root, "location");
        List<SuburbHint> hints = new ArrayList<>();
        for (Map<String, Object> hm : objList(locMap, "genericSuburbHints")) {
            String pat = str(hm, "pattern", "");
            String res = str(hm, "resolved", "");
            if (!pat.isEmpty() && !res.isEmpty()) {
                hints.add(new SuburbHint(Pattern.compile(pat, Pattern.CASE_INSENSITIVE), res));
            }
        }
        List<LocationTier> tiers = new ArrayList<>();
        for (Map<String, Object> tm : objList(locMap, "tiers")) {
            String kind = str(tm, "kind", "regex");
            String pat = str(tm, "pattern", "");
            String ex = str(tm, "excludePattern", "");
            tiers.add(new LocationTier(
                    kind,
                    num(tm, "score", 4.0),
                    bool(tm, "localZone", false),
                    bool(tm, "directTransit", false),
                    str(tm, "transitNote", ""),
                    pat.isEmpty() ? null : Pattern.compile(pat),
                    ex.isEmpty() ? null : Pattern.compile(ex)
            ));
        }

        CompiledLocation location = new CompiledLocation(
                str(locMap, "defaultLocation", "Metro City"),
                str(locMap, "homeLabel", "Local Zone"),
                str(locMap, "metroLabel", "Direct Transit"),
                Pattern.compile(str(locMap, "genericCityPattern", "^$"), Pattern.CASE_INSENSITIVE),
                str(locMap, "remoteResolvedLabel", "Remote"),
                Pattern.compile(str(locMap, "remoteWorkPattern", "\\bremote\\b")),
                Pattern.compile(str(locMap, "remoteOnsiteConflictPattern", "\\b5 days\\b"), Pattern.CASE_INSENSITIVE),
                List.copyOf(hints),
                List.copyOf(tiers),
                Pattern.compile(str(locMap, "fallbackCityPattern", "^$")),
                num(locMap, "fallbackCityScore", 4.0),
                bool(locMap, "fallbackCityLocalZone", false),
                bool(locMap, "fallbackCityDirectTransit", false),
                str(locMap, "fallbackCityNote", ""),
                num(locMap, "defaultScore", 4.0)
        );

        Map<String, Object> fitMap = obj(root, "fit");
        Map<String, Object> notesMap = obj(fitMap, "summaryNotes");
        FitProfile fit = new FitProfile(new FitSummaryNotes(
                str(notesMap, "retail", "Matches customer-facing retail sales and store operations experience"),
                str(notesMap, "officeAdmin", "Matches client triage, structured records, and administrative support"),
                str(notesMap, "itSupport", "Matches cross-OS troubleshooting and service-desk workflows"),
                str(notesMap, "tech", "Matches software engineering, backend APIs, and systems portfolio")
        ));

        List<ResumeDef> resumes = new ArrayList<>();
        for (Map<String, Object> rm : objList(root, "resumes")) {
            String key = str(rm, "key", "");
            String file = str(rm, "file", "");
            String subtitle = str(rm, "subtitle", "");
            if (!key.isEmpty() && !file.isEmpty()) {
                resumes.add(new ResumeDef(key, file, subtitle));
            }
        }

        Map<String, Object> repMap = obj(root, "reportPreset");
        ReportPreset reportPreset = new ReportPreset(
                str(repMap, "name", "generic"),
                str(repMap, "documentTitlePrefix", "Job Search Activity Log"),
                str(repMap, "heading", "Job Search Activity & Evidence Report"),
                str(repMap, "footerLabel", "Job Search Activity Evidence"),
                (int) Math.round(num(repMap, "maxBytes", TypstEffortBuilder.MAX_REPORT_BYTES)),
                str(repMap, "localeRegion", "US")
        );

        Map<String, Object> portMap = obj(root, "portal");
        PortalConfig portal = new PortalConfig(
                str(portMap, "defaultPortal", "SEEK"),
                str(portMap, "seekSiteKey", "AU-Main"),
                str(portMap, "seekWhere", "All Sydney NSW")
        );

        Map<String, Object> qaRoot = obj(root, "quickApply");
        Map<String, Object> qaTemplates = obj(qaRoot, "templates");
        Map<String, QuickApplyTemplate> templates = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : qaTemplates.entrySet()) {
            if (e.getValue() instanceof Map<?, ?>) {
                @SuppressWarnings("unchecked")
                Map<String, Object> tm = (Map<String, Object>) e.getValue();
                List<String> paras = strList(tm, "paragraphs");
                templates.put(e.getKey(), new QuickApplyTemplate(
                        paras,
                        str(tm, "pitch", ""),
                        str(tm, "signOff", "Yours sincerely,")
                ));
            }
        }

        return new WorkbenchProfile(
                profileId,
                candidate,
                location,
                fit,
                List.copyOf(resumes),
                reportPreset,
                portal,
                Map.copyOf(templates)
        );
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> obj(Map<String, Object> m, String key) {
        Object v = m.get(key);
        return v instanceof Map<?, ?> sub ? (Map<String, Object>) sub : Map.of();
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> objList(Map<String, Object> m, String key) {
        Object v = m.get(key);
        if (!(v instanceof List<?> l)) return List.of();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object item : l) {
            if (item instanceof Map<?, ?> sub) out.add((Map<String, Object>) sub);
        }
        return out;
    }

    private static List<String> strList(Map<String, Object> m, String key) {
        Object v = m.get(key);
        if (!(v instanceof List<?> l)) return List.of();
        List<String> out = new ArrayList<>();
        for (Object item : l) {
            if (item != null) out.add(item.toString());
        }
        return List.copyOf(out);
    }

    private static String str(Map<String, Object> m, String key, String fallback) {
        Object v = m.get(key);
        return v instanceof String s ? s : fallback;
    }

    private static double num(Map<String, Object> m, String key, double fallback) {
        Object v = m.get(key);
        return v instanceof Number n ? n.doubleValue() : fallback;
    }

    private static boolean bool(Map<String, Object> m, String key, boolean fallback) {
        Object v = m.get(key);
        return v instanceof Boolean b ? b : fallback;
    }
}
