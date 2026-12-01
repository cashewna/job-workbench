package dev.khong.workbench.domain;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Generates Typst 0.15 source documents for job search activity & effort evidence
 * PDFs (< 3 MiB hard cap + -list-only.pdf fallback).
 */
public final class TypstEffortBuilder {

    public static final int MAX_REPORT_BYTES = 3 * 1024 * 1024;
    public static final int MAX_WORKFORCE_BYTES = MAX_REPORT_BYTES;
    private static final Set<String> IMAGE_EXTS = Set.of(".jpg", ".jpeg", ".png");
    private static final Pattern ESCAPE_SPECIALS = Pattern.compile("([#$*_<>@\\[\\]`~])");

    private TypstEffortBuilder() {}

    public record DatePeriod(String from, String to) {}

    public static DatePeriod defaultMonthPeriod(LocalDate today) {
        YearMonth ym = YearMonth.from(today);
        return new DatePeriod(ym.atDay(1).toString(), ym.atEndOfMonth().toString());
    }

    public static String escapeTypst(String value) {
        if (value == null) return "";
        String normalized = value.replace("\r\n", "\n").replace("\r", "\n");
        normalized = normalized.replace("\\", "\\\\");
        normalized = ESCAPE_SPECIALS.matcher(normalized).replaceAll("\\\\$1");
        normalized = normalized.replace("//", "\\/\\/");
        return normalized;
    }

    public static String buildEffortTypstSource(
            EffortReport report,
            boolean includeImages,
            String candidateName,
            String candidateContact
    ) {
        return buildEffortTypstSource(
                report,
                includeImages,
                candidateName,
                candidateContact,
                ProfileLoader.defaultExample().reportPreset()
        );
    }

    public static String buildEffortTypstSource(
            EffortReport report,
            boolean includeImages,
            String candidateName,
            String candidateContact,
            WorkbenchProfile.ReportPreset preset
    ) {
        WorkbenchProfile.ReportPreset effectivePreset = preset == null
                ? ProfileLoader.defaultExample().reportPreset()
                : preset;
        WorkbenchProfile.CandidateInfo defaultCandidate = ProfileLoader.defaultExample().candidate();
        String name = (candidateName == null || candidateName.isBlank()) ? defaultCandidate.fullName() : candidateName;
        String contact = (candidateContact == null || candidateContact.isBlank())
                ? defaultCandidate.formattedContact()
                : candidateContact;

        List<String> lines = new ArrayList<>();
        lines.add("#set document(title: " + typstStr(effectivePreset.documentTitlePrefix() + " (" + report.from() + " to " + report.to() + ")") + ", author: " + typstStr(name) + ")");
        lines.add("#set page(paper: \"a4\", margin: (x: 15mm, y: 15mm), footer: [");
        lines.add("  #set text(size: 7.5pt, fill: rgb(\"#475569\"))");
        lines.add("  #grid(columns: (1fr, auto),");
        lines.add("    [Generated on " + escapeTypst(report.generatedOn()) + " · " + escapeTypst(effectivePreset.footerLabel()) + "],");
        lines.add("    [Page #context counter(page).display(\"1 of 1\", both: true)],");
        lines.add("  )");
        lines.add("])");
        String region = (effectivePreset.localeRegion() == null || effectivePreset.localeRegion().isBlank())
                ? "US"
                : effectivePreset.localeRegion();
        lines.add("#set text(font: \"Adwaita Sans\", size: 9pt, fill: rgb(\"#0f172a\"), lang: \"en\", region: " + typstStr(region) + ")");
        lines.add("#set par(leading: 0.55em)");
        lines.add("");
        lines.add("#let ink = rgb(\"#0f172a\")");
        lines.add("#let muted = rgb(\"#475569\")");
        lines.add("#let accent = rgb(\"#1d4e89\")");
        lines.add("#let border = rgb(\"#cbd5e1\")");
        lines.add("#let soft = rgb(\"#f1f5f9\")");
        lines.add("");
        lines.add("#grid(columns: (1fr, auto), align: (left + bottom, right + bottom),");
        lines.add("  [");
        lines.add("    #text(size: 16pt, weight: \"bold\", fill: accent)[" + escapeTypst(effectivePreset.heading()) + "]");
        lines.add("    #v(2pt)");
        lines.add("    #text(size: 9.5pt, fill: muted)[*Candidate:* " + escapeTypst(name) + " · " + escapeTypst(contact) + "]");
        lines.add("  ],");
        lines.add("  [");
        lines.add("    #box(fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: (x: 9pt, y: 6pt))[");
        lines.add("      #set text(size: 8.5pt)");
        lines.add("      *Reporting Period* \\ ");
        lines.add("      #text(font: \"Adwaita Mono\", size: 8.5pt)[" + escapeTypst(report.from()) + " to " + escapeTypst(report.to()) + "]");
        lines.add("    ]");
        lines.add("  ],");
        lines.add(")");
        lines.add("#v(8pt)");
        lines.add("#grid(columns: (1fr, 1fr, 1fr), gutter: 8pt,");
        lines.add("  box(width: 100%, fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: 8pt)[");
        lines.add("    #text(size: 7.5pt, fill: muted)[Number of applications] \\ ");
        lines.add("    #text(size: 14pt, weight: \"bold\", fill: accent)[" + report.total() + "]");
        lines.add("  ],");
        lines.add("  box(width: 100%, fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: 8pt)[");
        lines.add("    #text(size: 7.5pt, fill: muted)[Applications with evidence] \\ ");
        lines.add("    #text(size: 14pt, weight: \"bold\", fill: rgb(\"#15803d\"))[" + report.withEvidence() + "]");
        lines.add("  ],");
        lines.add("  box(width: 100%, fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: 8pt)[");
        lines.add("    #text(size: 7.5pt, fill: muted)[Missing evidence] \\ ");
        String missColor = report.missingEvidence() > 0 ? "rgb(\"#b45309\")" : "rgb(\"#475569\")";
        lines.add("    #text(size: 14pt, weight: \"bold\", fill: " + missColor + ")[" + report.missingEvidence() + "]");
        lines.add("  ],");
        lines.add(")");
        lines.add("#v(10pt)");
        lines.add("#text(size: 11pt, weight: \"bold\", fill: ink)[Submitted Job Applications]");
        lines.add("#v(4pt)");

        if (report.rows().isEmpty()) {
            lines.add("#box(width: 100%, fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: 12pt)[No submitted applications recorded in this period ("
                    + escapeTypst(report.from()) + " to " + escapeTypst(report.to()) + ").]");
        } else {
            lines.add("#table(");
            lines.add("  columns: (24pt, 58pt, 0.95fr, 1.5fr, 1.15fr, 1.25fr),");
            lines.add("  inset: 6pt,");
            lines.add("  stroke: 0.5pt + border,");
            lines.add("  fill: (_, y) => if y == 0 { soft } else { none },");
            lines.add("  align: (left, left, left, left, left, left),");
            lines.add("  table.header(");
            lines.add("    [*\\#*], [*Date*], [*Employer*], [*Position*], [*Applied Via / Ref*], [*Evidence Files*],");
            lines.add("  ),");

            for (EffortRow row : report.rows()) {
                String viaEsc = escapeTypst(row.via()).replace(".", ".\u200B");
                String viaBlock = (row.reference() != null && !row.reference().isEmpty() && !"-".equals(row.reference()) && !"\u2014".equals(row.reference()))
                        ? "[" + viaEsc + " \\ #text(size: 7.5pt, fill: muted)[Ref: " + escapeTypst(row.reference()) + "]]"
                        : "[" + viaEsc + "]";

                List<String> files = row.evidenceFiles() == null ? List.of() : row.evidenceFiles();
                String evBlock = !files.isEmpty()
                        ? "[#text(font: \"Adwaita Mono\", size: 7.2pt)[" + String.join(" \\ ", files.stream().map(TypstEffortBuilder::escapeTypst).toList()) + "]]"
                        : "[#text(fill: muted)[None attached]]";

                String urlBlock = (row.url() != null && !row.url().isEmpty())
                        ? " \\ #text(font: \"Adwaita Mono\", size: 6.8pt, fill: muted)[" + breakUrlForTable(row.url()) + "]"
                        : "";

                lines.add("  [" + row.num() + "],");
                lines.add("  [#text(font: \"Adwaita Mono\", size: 7.8pt)[" + escapeTypst(row.date()) + "]],");
                lines.add("  [*" + escapeTypst(row.company()) + "*],");
                lines.add("  [" + escapeTypst(row.role()) + urlBlock + "],");
                lines.add("  " + viaBlock + ",");
                lines.add("  " + evBlock + ",");
            }
            lines.add(")");
        }

        boolean anyEvidence = report.rows().stream().anyMatch(r -> r.evidenceFiles() != null && !r.evidenceFiles().isEmpty());
        if (includeImages && anyEvidence) {
            lines.add("#v(12pt)");
            lines.add("#text(size: 11pt, weight: \"bold\", fill: ink)[Supporting Confirmation Screenshots & Attachments]");

            for (EffortRow row : report.rows()) {
                List<String> files = row.evidenceFiles() == null ? List.of() : row.evidenceFiles();
                if (files.isEmpty()) continue;

                List<String> imageFiles = files.stream().filter(TypstEffortBuilder::isImageFile).toList();
                List<String> docFiles = files.stream().filter(f -> !isImageFile(f)).toList();

                lines.add("#v(8pt)");
                lines.add("#block(breakable: false)[");
                lines.add("  #text(size: 10pt, weight: \"bold\", fill: accent)[\\#" + row.num() + " - " + escapeTypst(row.company()) + " - " + escapeTypst(row.role()) + "]");
                lines.add("  #h(6pt)");
                lines.add("  #text(size: 8.5pt, fill: muted)[Applied " + escapeTypst(row.date()) + "]");
                lines.add("]");

                if (!imageFiles.isEmpty()) {
                    String cols = imageFiles.size() == 1 ? "(1fr)" : "(1fr, 1fr)";
                    lines.add("#v(4pt)");
                    lines.add("#grid(columns: " + cols + ", gutter: 8pt,");
                    for (String imgFile : imageFiles) {
                        String typPath = "/data/evidence/" + row.num() + "/" + imgFile;
                        lines.add("  box(width: 100%, stroke: 0.6pt + border, radius: 4pt, inset: 5pt)[");
                        lines.add("    #align(center)[#image(" + typstStr(typPath) + ", width: 100%, height: 92mm, fit: \"contain\")]");
                        lines.add("    #v(3pt)");
                        lines.add("    #align(center)[#text(font: \"Adwaita Mono\", size: 7pt, fill: muted)[" + escapeTypst(imgFile) + "]]");
                        lines.add("  ],");
                    }
                    lines.add(")");
                }

                if (!docFiles.isEmpty()) {
                    lines.add("#v(4pt)");
                    lines.add("#text(size: 8.5pt, fill: muted)[Additional non-image evidence stored in `data/evidence/"
                            + row.num() + "/` (attach separately if needed): #text(font: \"Adwaita Mono\")["
                            + escapeTypst(String.join(", ", docFiles)) + "]]");
                }
            }
        }

        return String.join("\n", lines) + "\n";
    }

    private static boolean isImageFile(String filename) {
        int dot = filename.lastIndexOf('.');
        if (dot < 0) return false;
        return IMAGE_EXTS.contains(filename.substring(dot).toLowerCase(Locale.ROOT));
    }

    private static String breakUrlForTable(String url) {
        return escapeTypst(url).replace(".", ".\u200B").replace("/", "/\u200B");
    }

    private static String typstStr(String value) {
        String s = value == null ? "" : value;
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }
}
