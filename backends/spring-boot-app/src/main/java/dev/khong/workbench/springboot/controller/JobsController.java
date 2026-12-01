package dev.khong.workbench.springboot.controller;

import dev.khong.workbench.domain.CatalogJob;
import dev.khong.workbench.springboot.ApiException;
import dev.khong.workbench.springboot.WorkbenchProperties;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.AddJobRequest;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.DuplicateJobErrorResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.JobsCatalogResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.LookupJobRequest;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.LookupJobResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ScoreJobsRequest;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ScoreJobsResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ScrapeJobsRequest;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ScrapeRunReceipt;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.StateUpdateResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.UpdateTriageRequest;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.UpdateTriageResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.UpsertJobIntelRequest;
import dev.khong.workbench.springboot.repo.WorkbenchRepository;
import dev.khong.workbench.springboot.service.SeekClientService;
import dev.khong.workbench.springboot.service.WorkbenchService;
import dev.khong.workbench.springboot.service.WorkbenchService.AddJobResult;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

@RestController
public class JobsController {

    private final WorkbenchService service;
    private final WorkbenchRepository repo;
    private final SeekClientService seekClient;
    private final WorkbenchProperties props;

    public JobsController(
            WorkbenchService service,
            WorkbenchRepository repo,
            SeekClientService seekClient,
            WorkbenchProperties props
    ) {
        this.service = service;
        this.repo = repo;
        this.seekClient = seekClient;
        this.props = props;
    }

    @GetMapping("/api/jobs")
    public JobsCatalogResponse listJobs(
            @RequestParam(required = false) String sector,
            @RequestParam(required = false) Boolean hills,
            @RequestParam(required = false) Boolean metroCbd,
            @RequestParam(required = false) Boolean fresh,
            @RequestParam(required = false) Boolean urgent,
            @RequestParam(required = false) String triage,
            @RequestParam(required = false) String portal,
            @RequestParam(required = false) String search,
            @RequestParam(defaultValue = "rating") String sort,
            @RequestParam(defaultValue = "0") int offset,
            @RequestParam(required = false) Integer limit
    ) {
        return service.listJobs(sector, hills, metroCbd, fresh, urgent, triage, portal, search, sort, offset, limit);
    }

    @PostMapping("/api/jobs/score")
    public ScoreJobsResponse scoreJobs(@RequestBody(required = false) ScoreJobsRequest req) {
        return service.scoreBatch(req);
    }

    @PostMapping("/api/jobs/lookup")
    public LookupJobResponse lookupJob(@RequestBody(required = false) LookupJobRequest req) {
        String rawUrl = req == null || req.url() == null ? "" : req.url();
        service.validateAndNormalize(rawUrl);
        return seekClient.lookup(rawUrl);
    }

    @PostMapping("/api/jobs/add")
    public ResponseEntity<?> addJob(@RequestBody(required = false) AddJobRequest req) {
        AddJobResult res = service.addJob(req);
        if (res.duplicateJobId() != null) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(new DuplicateJobErrorResponse(
                            "Job already exists in workbench (" + res.duplicateJobId() + ")",
                            "DUPLICATE_JOB",
                            res.duplicateJobId()
                    ));
        }
        return ResponseEntity.status(HttpStatus.CREATED).body(res.created());
    }

    @PostMapping("/api/jobs/scrape")
    public ScrapeRunReceipt scrapeJobs(@RequestBody(required = false) ScrapeJobsRequest req) {
        return service.scrapeSeek(req);
    }

    @PatchMapping("/api/jobs/{id}/triage")
    public UpdateTriageResponse updateTriage(
            @PathVariable String id,
            @RequestBody(required = false) UpdateTriageRequest req
    ) {
        String status = req == null ? null : req.triageStatus();
        if (status == null || !WorkbenchService.ALLOWED_TRIAGE.contains(status)) {
            throw new ApiException(400, "INVALID_TRIAGE_STATUS", "triageStatus must be Todo, Saved, or Skip");
        }
        String updatedAt = repo.updateTriage(id, status);
        if (updatedAt == null) {
            throw new ApiException(404, "JOB_NOT_FOUND", "Job not found: " + id);
        }
        return new UpdateTriageResponse(id, status, updatedAt);
    }

    @GetMapping("/api/state")
    public Map<String, String> getState() {
        return repo.getNonTodoStates();
    }

    @PostMapping("/api/state")
    @SuppressWarnings("unchecked")
    public StateUpdateResponse updateState(@RequestBody(required = false) Map<String, Object> body) {
        if (body == null) {
            throw new ApiException(400, "INVALID_STATE_PAYLOAD", "Request body must be JSON object");
        }
        Map<String, String> toUpdate = new LinkedHashMap<>();
        if (body.get("id") instanceof String id && body.get("status") instanceof String status) {
            if (!WorkbenchService.ALLOWED_TRIAGE.contains(status)) {
                throw new ApiException(400, "INVALID_TRIAGE_STATUS", "Invalid triage status: " + status);
            }
            toUpdate.put(id, status);
        } else {
            Object statusesObj = body.get("statuses");
            Map<String, Object> sourceMap = (statusesObj instanceof Map<?, ?> m)
                    ? (Map<String, Object>) m
                    : body;
            for (Map.Entry<String, Object> entry : sourceMap.entrySet()) {
                if (!(entry.getValue() instanceof String v) || !WorkbenchService.ALLOWED_TRIAGE.contains(v)) {
                    throw new ApiException(400, "INVALID_TRIAGE_STATUS", "Invalid triage status for " + entry.getKey());
                }
                toUpdate.put(entry.getKey(), v);
            }
        }
        return new StateUpdateResponse(repo.updateStatesBatch(toUpdate));
    }

    @PutMapping("/api/jobs/{id}/intel")
    public CatalogJob upsertIntel(
            @PathVariable String id,
            @RequestBody(required = false) UpsertJobIntelRequest req
    ) {
        if (req == null) {
            throw new ApiException(400, "INVALID_INTEL_PAYLOAD", "Request body must be JSON object");
        }
        CatalogJob updated = repo.upsertIntel(id, req.toDomain(), props.effectiveTodayIso(null));
        if (updated == null) {
            throw new ApiException(404, "JOB_NOT_FOUND", "Job not found: " + id);
        }
        return updated;
    }
}
