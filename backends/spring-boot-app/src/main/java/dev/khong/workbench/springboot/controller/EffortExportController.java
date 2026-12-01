package dev.khong.workbench.springboot.controller;

import dev.khong.workbench.domain.MarkdownCsvExporter;
import dev.khong.workbench.springboot.ApiException;
import dev.khong.workbench.springboot.WorkbenchProperties;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.CompileEffortPdfRequest;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.EffortPdfResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.EffortReportResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ProfileResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ProfileSettingsUpdateRequest;
import dev.khong.workbench.springboot.repo.WorkbenchRepository;
import dev.khong.workbench.springboot.service.WorkbenchService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Pattern;

@RestController
public class EffortExportController {

    private static final Pattern EFFORT_PDF_RE =
            Pattern.compile("^job-search-effort-[a-zA-Z0-9._-]+\\.pdf$");

    private final WorkbenchService service;
    private final WorkbenchRepository repo;
    private final WorkbenchProperties props;

    public EffortExportController(WorkbenchService service, WorkbenchRepository repo, WorkbenchProperties props) {
        this.service = service;
        this.repo = repo;
        this.props = props;
    }

    @GetMapping("/api/effort")
    public EffortReportResponse getEffort(
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to
    ) {
        return service.toEffortResponse(service.buildEffort(from, to));
    }

    @PostMapping("/api/effort-pdf")
    public EffortPdfResponse compileEffortPdf(@RequestBody(required = false) CompileEffortPdfRequest req) {
        String from = req == null ? null : req.from();
        String to = req == null ? null : req.to();
        boolean listOnly = req != null && Boolean.TRUE.equals(req.listOnly());
        return service.compileEffortPdf(from, to, listOnly);
    }

    @GetMapping("/api/effort-pdf/{filename}")
    public ResponseEntity<byte[]> downloadEffortPdf(@PathVariable String filename) {
        if (filename == null || !EFFORT_PDF_RE.matcher(filename).matches()) {
            throw new ApiException(404, "PDF_NOT_FOUND", "Effort PDF not found");
        }
        Path outDir = props.resolvedDataDir().resolve("output").resolve("workforce-australia").normalize();
        Path filePath = outDir.resolve(filename).normalize();
        if (!filePath.startsWith(outDir) || !Files.exists(filePath)) {
            throw new ApiException(404, "PDF_NOT_FOUND", "Effort PDF not found");
        }
        return readPdfResponse(filePath, filename, "PDF_NOT_FOUND");
    }

    @GetMapping("/api/profile")
    public ProfileResponse getProfile() {
        return service.getProfile();
    }

    @PutMapping("/api/profile/settings")
    public ProfileResponse updateProfileSettings(@RequestBody(required = false) ProfileSettingsUpdateRequest req) {
        return service.updateProfileSettings(req);
    }

    @GetMapping("/api/resumes/{filename}")
    public ResponseEntity<byte[]> downloadResume(@PathVariable String filename) {
        Path filePath = service.resolveResumePath(filename);
        if (filePath == null || !Files.exists(filePath)) {
            throw new ApiException(404, "RESUME_NOT_FOUND", "Resume PDF not found");
        }
        return readPdfResponse(filePath, filename, "RESUME_NOT_FOUND");
    }

    @GetMapping("/api/export/tracker.md")
    public ResponseEntity<String> exportTrackerMarkdown() {
        String md = MarkdownCsvExporter.toTrackerMarkdown(repo.getTrackerRowsForExport());
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_TYPE, "text/markdown; charset=utf-8")
                .body(md);
    }

    @GetMapping("/api/export/jobs.csv")
    public ResponseEntity<String> exportJobsCsv() {
        String todayIso = props.effectiveTodayIso(null);
        String csv = MarkdownCsvExporter.toJobsCsv(repo.loadActiveCatalog(todayIso).jobs());
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_TYPE, "text/csv; charset=utf-8")
                .body(csv);
    }

    private ResponseEntity<byte[]> readPdfResponse(Path filePath, String filename, String errorCode) {
        try {
            byte[] bytes = Files.readAllBytes(filePath);
            return ResponseEntity.ok()
                    .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_PDF_VALUE)
                    .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"" + filename + "\"")
                    .body(bytes);
        } catch (IOException ex) {
            throw new ApiException(500, errorCode, "Failed to read PDF: " + ex.getMessage());
        }
    }
}
