package dev.khong.workbench.quarkus.service;

import dev.khong.workbench.domain.EffortReport;
import dev.khong.workbench.domain.TypstEffortBuilder;
import dev.khong.workbench.domain.WorkbenchProfile;
import dev.khong.workbench.quarkus.ApiException;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.EffortPdfResponse;
import jakarta.enterprise.context.ApplicationScoped;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

@ApplicationScoped
public class TypstService {

    private static final Pattern IMAGE_LINE = Pattern.compile(
            "^([ \\t]*)#align\\(center\\)\\[#image\\(\"/data/evidence/([^\"]+)\",[^\\]]*\\)\\]",
            Pattern.MULTILINE
    );

    public EffortPdfResponse compileEffortPdf(EffortReport report, Path dataDir, boolean requestedListOnly) {
        return compileEffortPdf(report, dataDir, requestedListOnly, null, null, null);
    }

    public EffortPdfResponse compileEffortPdf(
            EffortReport report,
            Path dataDir,
            boolean requestedListOnly,
            String candidateName,
            String candidateContact,
            WorkbenchProfile.ReportPreset preset
    ) {
        try {
            Path outDir = dataDir.resolve("output/workforce-australia");
            Files.createDirectories(outDir);

            String suffix = requestedListOnly ? "-list-only" : "";
            String filename = "job-search-effort-" + report.from() + "-to-" + report.to() + suffix + ".pdf";
            Path outPdf = outDir.resolve(filename);
            int maxBytes = preset != null && preset.maxBytes() > 0 ? preset.maxBytes() : TypstEffortBuilder.MAX_REPORT_BYTES;

            long sizeBytes = runTypstCompile(
                    TypstEffortBuilder.buildEffortTypstSource(report, !requestedListOnly, candidateName, candidateContact, preset),
                    dataDir,
                    outPdf
            );
            boolean fallbackApplied = false;
            boolean finalListOnly = requestedListOnly;

            if (!requestedListOnly && sizeBytes >= maxBytes) {
                filename = "job-search-effort-" + report.from() + "-to-" + report.to() + "-list-only.pdf";
                outPdf = outDir.resolve(filename);
                sizeBytes = runTypstCompile(
                        TypstEffortBuilder.buildEffortTypstSource(report, false, candidateName, candidateContact, preset),
                        dataDir,
                        outPdf
                );
                fallbackApplied = true;
                finalListOnly = true;
            }

            String encoded = URLEncoder.encode(filename, StandardCharsets.UTF_8).replace("+", "%20");
            return new EffortPdfResponse(
                    filename,
                    "/api/effort-pdf/" + encoded,
                    sizeBytes,
                    sizeBytes < maxBytes,
                    finalListOnly,
                    fallbackApplied,
                    report.total(),
                    report.withEvidence(),
                    report.missingEvidence()
            );
        } catch (IOException ex) {
            throw new ApiException(500, "TYPST_IO_ERROR", "Failed to prepare effort PDF: " + ex.getMessage());
        }
    }

    private long runTypstCompile(String rawSource, Path dataDir, Path outPdf) throws IOException {
        Path workDir = Files.createTempDirectory("jw-typst-");
        try {
            Files.createSymbolicLink(workDir.resolve("data"), dataDir);
            Path typPath = workDir.resolve("effort.typ");
            Files.writeString(typPath, guardMissingEvidenceImages(rawSource, dataDir), StandardCharsets.UTF_8);

            ProcessBuilder pb = new ProcessBuilder(
                    "typst", "compile", "--root", workDir.toString(), typPath.toString(), outPdf.toString()
            );
            pb.redirectErrorStream(true);
            Process proc = pb.start();
            String output = new String(proc.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            int code = proc.waitFor();
            if (code != 0) {
                throw new ApiException(500, "TYPST_COMPILE_FAILED", "typst exited " + code + ": " + output);
            }
            return Files.size(outPdf);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new ApiException(500, "TYPST_INTERRUPTED", "Typst compilation interrupted");
        } finally {
            deleteRecursively(workDir);
        }
    }

    private static String guardMissingEvidenceImages(String source, Path dataDir) {
        Matcher m = IMAGE_LINE.matcher(source);
        StringBuilder sb = new StringBuilder();
        while (m.find()) {
            String indent = m.group(1);
            String relPath = m.group(2);
            Path diskPath = dataDir.resolve("evidence").resolve(relPath);
            if (Files.exists(diskPath)) {
                m.appendReplacement(sb, Matcher.quoteReplacement(m.group(0)));
            } else {
                m.appendReplacement(
                        sb,
                        Matcher.quoteReplacement(indent + "#align(center)[#text(size: 7.5pt, fill: muted)[(Evidence file not on disk)]]")
                );
            }
        }
        m.appendTail(sb);
        return sb.toString();
    }

    private static void deleteRecursively(Path dir) {
        try (Stream<Path> walk = Files.walk(dir)) {
            walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {}
            });
        } catch (IOException ignored) {}
    }
}
