package dev.khong.workbench.domain;

import java.net.URI;
import java.util.List;

/**
 * Pure Java exporters rendering Markdown tracker tables (career-ops compatible)
 * and RFC 4180 CSV job catalogs.
 */
public final class MarkdownCsvExporter {

    private MarkdownCsvExporter() {}

    public record TrackerRowView(
            int num,
            String date,
            String company,
            String role,
            String scoreLabel,
            String status,
            String pdfStatus,
            String reportRef,
            String notes,
            String url
    ) {}

    public static String toTrackerMarkdown(List<TrackerRowView> rows) {
        StringBuilder sb = new StringBuilder();
        sb.append("| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n");
        sb.append("|---|------|---------|------|-------|--------|-----|--------|-------|-----|\n");
        if (rows != null) {
            for (TrackerRowView r : rows) {
                String urlCell = formatUrlCell(r.url());
                sb.append("| ")
                        .append(r.num()).append(" | ")
                        .append(cleanPipe(r.date())).append(" | ")
                        .append(cleanPipe(r.company())).append(" | ")
                        .append(cleanPipe(r.role())).append(" | ")
                        .append(cleanPipe(r.scoreLabel().isEmpty() ? "—" : r.scoreLabel())).append(" | ")
                        .append(cleanPipe(r.status())).append(" | ")
                        .append(cleanPipe(r.pdfStatus().isEmpty() ? "❌" : r.pdfStatus())).append(" | ")
                        .append(cleanPipe(r.reportRef().isEmpty() ? "—" : r.reportRef())).append(" | ")
                        .append(cleanPipe(r.notes())).append(" | ")
                        .append(urlCell).append(" |\n");
            }
        }
        return sb.toString();
    }

    public static String toJobsCsv(List<CatalogJob> jobs) {
        StringBuilder sb = new StringBuilder();
        sb.append("id,sector,company,role,location,hills,metroCbd,workType,salary,timing,posted,closes,urgent,fresh,locScore,fitScore,licenceRisk,rating,resumeTrack,clMode,triageStatus,trackerNum,trackerStatus,primaryUrl,note\n");
        if (jobs != null) {
            for (CatalogJob j : jobs) {
                String primaryUrl = (j.links() != null && !j.links().isEmpty()) ? j.links().getFirst().url() : "";
                sb.append(csvCell(j.id())).append(',')
                        .append(csvCell(j.sector())).append(',')
                        .append(csvCell(j.company())).append(',')
                        .append(csvCell(j.role())).append(',')
                        .append(csvCell(j.location())).append(',')
                        .append(j.hills()).append(',')
                        .append(j.metroCbd()).append(',')
                        .append(csvCell(j.workType())).append(',')
                        .append(csvCell(j.salary())).append(',')
                        .append(csvCell(j.timing())).append(',')
                        .append(csvCell(j.posted())).append(',')
                        .append(csvCell(j.closes())).append(',')
                        .append(j.urgent()).append(',')
                        .append(j.fresh()).append(',')
                        .append(j.locScore()).append(',')
                        .append(j.fitScore()).append(',')
                        .append(j.licenceRisk()).append(',')
                        .append(j.rating()).append(',')
                        .append(csvCell(j.resumeTrack())).append(',')
                        .append(csvCell(j.clMode())).append(',')
                        .append(csvCell(j.triageStatus())).append(',')
                        .append(j.trackerNum() == null ? "" : j.trackerNum()).append(',')
                        .append(csvCell(j.trackerStatus() == null ? "" : j.trackerStatus())).append(',')
                        .append(csvCell(primaryUrl)).append(',')
                        .append(csvCell(j.note()))
                        .append('\n');
            }
        }
        return sb.toString();
    }

    private static String cleanPipe(String s) {
        if (s == null) return "";
        return s.replaceAll("[\\r\\n\\t]+", " ").replace("|", "/").trim();
    }

    private static String formatUrlCell(String url) {
        if (url == null || url.isBlank()) return "—";
        String clean = url.trim();
        try {
            String host = URI.create(clean).getHost();
            String label = host != null ? host.replaceFirst("^www\\.", "") : "link";
            return "[" + label + "](" + clean + ")";
        } catch (IllegalArgumentException ex) {
            return cleanPipe(clean);
        }
    }

    private static String csvCell(String s) {
        if (s == null) return "";
        String singleLine = s.replace("\r\n", " ").replace('\n', ' ').replace('\r', ' ');
        boolean needsQuotes = singleLine.contains(",") || singleLine.contains("\"");
        if (!needsQuotes) return singleLine;
        return "\"" + singleLine.replace("\"", "\"\"") + "\"";
    }
}
