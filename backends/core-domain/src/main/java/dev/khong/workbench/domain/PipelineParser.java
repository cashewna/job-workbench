package dev.khong.workbench.domain;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure Java parser for data/pipeline.md and data/applications.md markdown tables,
 * matching career-ops/data/workbench/parser.mjs.
 */
public final class PipelineParser {

    private static final Pattern PENDING_HEADER = Pattern.compile("^##\\s+Pending\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern ANY_H2 = Pattern.compile("^##\\s+");
    private static final Pattern META_PREFIX = Pattern.compile("^(?:posted|source|closes):", Pattern.CASE_INSENSITIVE);
    private static final Pattern BRACKET_SUFFIX = Pattern.compile("\\[([^\\]]+)\\]\\s*$");
    private static final Pattern CASUAL_VACATION = Pattern.compile("Casual/Vacation", Pattern.CASE_INSENSITIVE);
    private static final Pattern POSTED_DATE = Pattern.compile("posted:\\s*(\\d{4}-\\d{2}-\\d{2})", Pattern.CASE_INSENSITIVE);
    private static final Pattern CLOSES_DATE = Pattern.compile("closes\\s+(\\d{4}-\\d{2}-\\d{2})", Pattern.CASE_INSENSITIVE);
    private static final Pattern HREF_LINK = Pattern.compile("\\((https?://[^)]+)\\)");

    private static final Pattern WT_CASUAL = Pattern.compile("\\bcasual\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern WT_PART_TIME = Pattern.compile("\\bpart[- ]time\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern WT_INTERN = Pattern.compile("\\bintern(?:ship)?\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern WT_INTERN_META = Pattern.compile("\\binternship\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern WT_CONTRACT = Pattern.compile("\\bcontract\\b|\\btemp\\b|\\bftc\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern WT_FULL_TIME = Pattern.compile("\\bfull[- ]time\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern WT_ENTRY = Pattern.compile("\\bentry level\\b", Pattern.CASE_INSENSITIVE);

    private PipelineParser() {}

    public static List<JobInput> parsePipelineText(String md) {
        List<JobInput> entries = new ArrayList<>();
        if (md == null || md.isEmpty()) return entries;
        String[] lines = md.split("\\r?\\n");
        boolean inPending = false;

        for (String rawLine : lines) {
            String line = rawLine.trim();
            if (PENDING_HEADER.matcher(line).find()) {
                inPending = true;
                continue;
            }
            if (ANY_H2.matcher(line).find()) {
                if (inPending) break;
                continue;
            }
            if (!inPending || !line.startsWith("- [ ] ")) continue;

            String payload = line.substring(6).trim();
            List<String> cells = splitRowCells(payload);
            if (cells.size() < 3) continue;

            String rawUrl = cells.get(0);
            String company = cells.get(1).isEmpty() ? "Unknown" : cells.get(1);
            String rawRole = cells.get(2).isEmpty() ? "Role" : cells.get(2);
            String location = "";
            String meta = "";

            if (cells.size() == 4) {
                if (META_PREFIX.matcher(cells.get(3)).find()) {
                    meta = cells.get(3);
                } else {
                    location = cells.get(3);
                }
            } else if (cells.size() >= 5) {
                location = cells.get(3);
                meta = String.join(" | ", cells.subList(4, cells.size()));
            }

            WorkTypeExtraction wt = extractWorkType(rawRole, meta);
            Matcher postedM = POSTED_DATE.matcher(meta);
            Matcher closesM = CLOSES_DATE.matcher(meta);
            NormalizedUrl linkInfo = UrlCanonicalizer.normalizeSeekUrl(rawUrl);

            entries.add(new JobInput(
                    rawUrl,
                    linkInfo.url(),
                    linkInfo.portal(),
                    linkInfo.label(),
                    linkInfo.seekId(),
                    company,
                    wt.role(),
                    location.isEmpty() ? "Sydney NSW" : location,
                    wt.workType(),
                    postedM.find() ? postedM.group(1) : "",
                    closesM.find() ? closesM.group(1) : "",
                    meta,
                    "Todo"
            ));
        }
        return entries;
    }

    public static TrackerIndex parseTrackerText(String md) {
        Map<String, TrackerMatch> byUrl = new HashMap<>();
        Map<String, TrackerMatch> bySeekId = new HashMap<>();
        Map<String, TrackerMatch> byWfaId = new HashMap<>();
        Map<String, TrackerMatch> byCompanyRole = new HashMap<>();
        if (md == null || md.isEmpty()) {
            return new TrackerIndex(byUrl, bySeekId, byWfaId, byCompanyRole);
        }

        for (String rawLine : md.split("\\r?\\n")) {
            String line = rawLine.trim();
            if (!line.startsWith("|")) continue;
            String[] rawCols = line.split("\\|", -1);
            if (rawCols.length < 9) continue; // leading empty + >=7 inner cols + trailing empty
            List<String> cols = new ArrayList<>(rawCols.length - 2);
            for (int i = 1; i < rawCols.length - 1; i++) {
                cols.add(rawCols[i].trim());
            }
            if (cols.size() < 7) continue;

            int num;
            try {
                num = Integer.parseInt(cols.get(0));
            } catch (NumberFormatException ignored) {
                continue;
            }
            if (num <= 0) continue;

            String company = cols.get(2);
            String role = cols.get(3);
            String score = cols.get(4);
            String status = cols.get(5).replace("**", "").trim();
            String urlCell = cols.size() > 9 ? cols.get(9) : "";
            Matcher hrefM = HREF_LINK.matcher(urlCell);
            String url = hrefM.find() ? hrefM.group(1).trim() : "";

            TrackerMatch rec = new TrackerMatch(num, company, role, score, status, url);
            if (!url.isEmpty()) {
                byUrl.put(UrlCanonicalizer.stripTrailingSlash(url), rec);
                byUrl.put(UrlCanonicalizer.stripQueryAndTrailingSlash(url), rec);
                NormalizedUrl norm = UrlCanonicalizer.normalizeSeekUrl(url);
                if (norm.seekId() != null) bySeekId.put(norm.seekId(), rec);
                String wfaId = UrlCanonicalizer.extractWfaId(url);
                if (wfaId != null) byWfaId.put(wfaId, rec);
            }
            byCompanyRole.put(UrlCanonicalizer.normKey(company, role), rec);
        }
        return new TrackerIndex(byUrl, bySeekId, byWfaId, byCompanyRole);
    }

    private static List<String> splitRowCells(String line) {
        List<String> parts = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        for (int i = 0; i < line.length(); i++) {
            char c = line.charAt(i);
            if (c == '\\' && i + 1 < line.length() && line.charAt(i + 1) == '|') {
                cur.append('|');
                i++;
                continue;
            }
            if (c == '|') {
                parts.add(unescapeMd(cur.toString().trim()));
                cur.setLength(0);
            } else {
                cur.append(c);
            }
        }
        parts.add(unescapeMd(cur.toString().trim()));
        return parts;
    }

    private static String unescapeMd(String str) {
        if (str == null) return "";
        return str.replace("\\|", "|")
                .replace("\\[", "[")
                .replace("\\]", "]")
                .trim();
    }

    private record WorkTypeExtraction(String role, String workType) {}

    private static WorkTypeExtraction extractWorkType(String role, String meta) {
        Matcher m = BRACKET_SUFFIX.matcher(role);
        if (m.find()) {
            String cleanRole = role.substring(0, m.start()).trim();
            String wt = CASUAL_VACATION.matcher(m.group(1)).replaceAll("Casual");
            return new WorkTypeExtraction(cleanRole, wt);
        }
        if (WT_CASUAL.matcher(meta).find()) return new WorkTypeExtraction(role, "Casual");
        if (WT_PART_TIME.matcher(meta).find()) return new WorkTypeExtraction(role, "Part time");
        if (WT_INTERN.matcher(role).find() || WT_INTERN_META.matcher(meta).find()) return new WorkTypeExtraction(role, "Internship");
        if (WT_CONTRACT.matcher(meta).find()) return new WorkTypeExtraction(role, "Contract / Temp");
        if (WT_FULL_TIME.matcher(meta).find()) return new WorkTypeExtraction(role, "Full time");
        if (WT_ENTRY.matcher(meta).find()) return new WorkTypeExtraction(role, "Entry level");
        return new WorkTypeExtraction(role, "Not specified");
    }
}
