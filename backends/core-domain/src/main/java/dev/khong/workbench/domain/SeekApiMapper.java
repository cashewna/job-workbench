package dev.khong.workbench.domain;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Maps a raw SEEK v5 API search result item into normalized SeekJobMetadata.
 * Parity with career-ops/data/workbench/add-job-service.mjs parseSeekApiItem().
 */
public final class SeekApiMapper {

    private static final Pattern ISO_DATE = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}$");
    private static final Pattern WHITESPACE = Pattern.compile("[\\r\\n\\t]+|\\s+");

    private SeekApiMapper() {}

    @SuppressWarnings("unchecked")
    public static SeekJobMetadata fromMap(Map<String, Object> item, String fallbackSeekId) {
        if (item == null) {
            String sid = fallbackSeekId == null ? "" : fallbackSeekId;
            return new SeekJobMetadata(sid, "", "", "", "", "", "", "", "", List.of(), "", "", "");
        }

        Map<String, Object> cls = firstMap(item.get("classifications"));
        Map<String, Object> loc = firstMap(item.get("locations"));

        String workType = "";
        if (item.get("workTypes") instanceof List<?> wt && !wt.isEmpty()) {
            for (Object o : wt) {
                String c = cleanStr(o);
                if (!c.isEmpty()) {
                    workType = c;
                    break;
                }
            }
        }

        List<String> bulletPoints = new ArrayList<>();
        if (item.get("bulletPoints") instanceof List<?> bp) {
            for (Object o : bp) {
                String c = cleanStr(o);
                if (!c.isEmpty()) bulletPoints.add(c);
            }
        }

        String workArrangement = "";
        if (item.get("workArrangements") instanceof Map<?, ?> wa) {
            workArrangement = cleanStr(wa.get("displayText"));
            if (workArrangement.isEmpty() && wa.get("data") instanceof List<?> dataList) {
                List<String> labels = new ArrayList<>();
                for (Object d : dataList) {
                    if (d instanceof Map<?, ?> dm) {
                        Object lbl = dm.get("label");
                        String text = lbl instanceof Map<?, ?> lm ? cleanStr(lm.get("text")) : cleanStr(lbl);
                        if (!text.isEmpty()) labels.add(text);
                    }
                }
                workArrangement = String.join(", ", labels);
            }
        }

        String rawListingDate = item.get("listingDate") == null ? "" : item.get("listingDate").toString();
        String rawDate = rawListingDate.length() >= 10 ? rawListingDate.substring(0, 10) : rawListingDate;
        String postedDate = ISO_DATE.matcher(rawDate).matches() ? rawDate : "";

        Object idObj = item.get("id");
        String seekId = idObj != null ? idObj.toString() : (fallbackSeekId == null ? "" : fallbackSeekId);
        String title = cleanStr(item.get("title"));

        String company = cleanStr(item.get("companyName"));
        if (company.isEmpty() && item.get("advertiser") instanceof Map<?, ?> adv) {
            company = cleanStr(adv.get("description"));
        }
        if (company.isEmpty() && item.get("employer") instanceof Map<?, ?> emp) {
            company = cleanStr(emp.get("name"));
        }

        String classification = "";
        String subclassification = "";
        if (cls != null) {
            if (cls.get("classification") instanceof Map<?, ?> cm) classification = cleanStr(cm.get("description"));
            if (cls.get("subclassification") instanceof Map<?, ?> sm) subclassification = cleanStr(sm.get("description"));
        }

        return new SeekJobMetadata(
                seekId,
                title,
                title,
                company,
                loc != null ? cleanStr(loc.get("label")) : "",
                workType,
                postedDate,
                cleanStr(item.get("salaryLabel")),
                cleanStr(item.get("teaser")),
                List.copyOf(bulletPoints),
                classification,
                subclassification,
                workArrangement
        );
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> firstMap(Object listObj) {
        if (listObj instanceof List<?> list && !list.isEmpty() && list.getFirst() instanceof Map<?, ?> m) {
            return (Map<String, Object>) m;
        }
        return null;
    }

    private static String cleanStr(Object val) {
        if (val == null) return "";
        return WHITESPACE.matcher(val.toString()).replaceAll(" ").trim();
    }
}
