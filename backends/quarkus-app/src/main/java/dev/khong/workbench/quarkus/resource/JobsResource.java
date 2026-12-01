package dev.khong.workbench.quarkus.resource;

import dev.khong.workbench.domain.CatalogJob;
import dev.khong.workbench.quarkus.ApiException;
import dev.khong.workbench.quarkus.WorkbenchConfig;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.AddJobRequest;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.DuplicateJobErrorResponse;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.JobsCatalogResponse;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.LookupJobRequest;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.LookupJobResponse;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.ScoreJobsRequest;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.ScoreJobsResponse;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.ScrapeJobsRequest;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.ScrapeRunReceipt;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.StateUpdateResponse;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.UpdateTriageRequest;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.UpdateTriageResponse;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.UpsertJobIntelRequest;
import dev.khong.workbench.quarkus.repo.WorkbenchRepository;
import dev.khong.workbench.quarkus.service.SeekClientService;
import dev.khong.workbench.quarkus.service.WorkbenchService;
import dev.khong.workbench.quarkus.service.WorkbenchService.AddJobResult;
import jakarta.inject.Inject;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.PATCH;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.PUT;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.QueryParam;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;

import java.util.LinkedHashMap;
import java.util.Map;

@Path("/api")
@Produces(MediaType.APPLICATION_JSON)
public class JobsResource {

    @Inject
    WorkbenchService service;

    @Inject
    WorkbenchRepository repo;

    @Inject
    SeekClientService seekClient;

    @Inject
    WorkbenchConfig config;

    @GET
    @Path("/jobs")
    public JobsCatalogResponse listJobs(
            @QueryParam("sector") String sector,
            @QueryParam("hills") Boolean hills,
            @QueryParam("metroCbd") Boolean metroCbd,
            @QueryParam("fresh") Boolean fresh,
            @QueryParam("urgent") Boolean urgent,
            @QueryParam("triage") String triage,
            @QueryParam("portal") String portal,
            @QueryParam("search") String search,
            @QueryParam("sort") @DefaultValue("rating") String sort,
            @QueryParam("offset") @DefaultValue("0") int offset,
            @QueryParam("limit") Integer limit
    ) {
        return service.listJobs(sector, hills, metroCbd, fresh, urgent, triage, portal, search, sort, offset, limit);
    }

    @POST
    @Path("/jobs/score")
    @Consumes(MediaType.APPLICATION_JSON)
    public ScoreJobsResponse scoreJobs(ScoreJobsRequest req) {
        return service.scoreBatch(req);
    }

    @POST
    @Path("/jobs/lookup")
    @Consumes(MediaType.APPLICATION_JSON)
    public LookupJobResponse lookupJob(LookupJobRequest req) {
        String rawUrl = req == null || req.url() == null ? "" : req.url();
        service.validateAndNormalize(rawUrl);
        return seekClient.lookup(rawUrl);
    }

    @POST
    @Path("/jobs/add")
    @Consumes(MediaType.APPLICATION_JSON)
    public Response addJob(AddJobRequest req) {
        AddJobResult res = service.addJob(req);
        if (res.duplicateJobId() != null) {
            return Response.status(Response.Status.CONFLICT)
                    .entity(new DuplicateJobErrorResponse(
                            "Job already exists in workbench (" + res.duplicateJobId() + ")",
                            "DUPLICATE_JOB",
                            res.duplicateJobId()
                    ))
                    .build();
        }
        return Response.status(Response.Status.CREATED).entity(res.created()).build();
    }

    @POST
    @Path("/jobs/scrape")
    @Consumes(MediaType.APPLICATION_JSON)
    public ScrapeRunReceipt scrapeJobs(ScrapeJobsRequest req) {
        return service.scrapeSeek(req);
    }

    @PATCH
    @Path("/jobs/{id}/triage")
    @Consumes(MediaType.APPLICATION_JSON)
    public UpdateTriageResponse updateTriage(
            @PathParam("id") String id,
            UpdateTriageRequest req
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

    @GET
    @Path("/state")
    public Map<String, String> getState() {
        return repo.getNonTodoStates();
    }

    @POST
    @Path("/state")
    @Consumes(MediaType.APPLICATION_JSON)
    @SuppressWarnings("unchecked")
    public StateUpdateResponse updateState(Map<String, Object> body) {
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

    @PUT
    @Path("/jobs/{id}/intel")
    @Consumes(MediaType.APPLICATION_JSON)
    public CatalogJob upsertIntel(
            @PathParam("id") String id,
            UpsertJobIntelRequest req
    ) {
        if (req == null) {
            throw new ApiException(400, "INVALID_INTEL_PAYLOAD", "Request body must be JSON object");
        }
        CatalogJob updated = repo.upsertIntel(id, req.toDomain(), config.effectiveTodayIso(null));
        if (updated == null) {
            throw new ApiException(404, "JOB_NOT_FOUND", "Job not found: " + id);
        }
        return updated;
    }
}
