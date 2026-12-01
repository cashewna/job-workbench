package dev.khong.workbench.springboot.controller;

import dev.khong.workbench.springboot.ApiException;
import dev.khong.workbench.springboot.WorkbenchProperties;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ApplicationRecord;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.UploadEvidenceResponse;
import dev.khong.workbench.springboot.service.WorkbenchService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

@RestController
public class ApplicationsController {

    private final WorkbenchService service;
    private final WorkbenchProperties props;

    public ApplicationsController(WorkbenchService service, WorkbenchProperties props) {
        this.service = service;
        this.props = props;
    }

    @PostMapping(value = "/api/apply", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<ApplicationRecord> apply(
            @RequestParam(required = false) String jobId,
            @RequestParam(required = false) String company,
            @RequestParam(required = false) String role,
            @RequestParam(required = false) String via,
            @RequestParam(required = false) String appliedDate,
            @RequestParam(required = false) String url,
            @RequestParam(required = false) String scoreLabel,
            @RequestParam(required = false, defaultValue = "Applied") String status,
            @RequestParam(required = false) String notes,
            @RequestParam(value = "evidence", required = false) List<MultipartFile> evidence
    ) {
        ApplicationRecord created = service.applyAndStoreEvidence(
                jobId, company, role, via, appliedDate, url, scoreLabel, status, notes, evidence
        );
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @PostMapping(value = "/api/applications/{id}/evidence", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<UploadEvidenceResponse> uploadEvidence(
            @PathVariable long id,
            @RequestParam(value = "files", required = false) List<MultipartFile> files
    ) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(new UploadEvidenceResponse(id, service.uploadEvidence(id, files)));
    }

    @GetMapping("/api/applications/{id}/evidence/{filename}")
    public ResponseEntity<byte[]> downloadEvidence(
            @PathVariable long id,
            @PathVariable String filename
    ) {
        if (id < 1) {
            throw new ApiException(400, "INVALID_APPLICATION_ID", "Invalid application ID");
        }
        String ext = service.validateEvidenceDownload(filename);
        Path appDir = props.resolvedDataDir().resolve("evidence").resolve(String.valueOf(id)).normalize();
        Path filePath = appDir.resolve(filename).normalize();
        if (!filePath.startsWith(appDir) || !Files.exists(filePath)) {
            throw new ApiException(404, "EVIDENCE_NOT_FOUND", "Evidence file not found");
        }
        try {
            byte[] bytes = Files.readAllBytes(filePath);
            String mime = WorkbenchService.MIME_BY_EXT.getOrDefault(ext, MediaType.APPLICATION_OCTET_STREAM_VALUE);
            return ResponseEntity.ok()
                    .header(HttpHeaders.CONTENT_TYPE, mime)
                    .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"" + filename + "\"")
                    .body(bytes);
        } catch (IOException ex) {
            throw new ApiException(500, "EVIDENCE_READ_ERROR", "Failed to read evidence file: " + ex.getMessage());
        }
    }
}
