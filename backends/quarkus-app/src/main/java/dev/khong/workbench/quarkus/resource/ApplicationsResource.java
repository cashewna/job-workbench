package dev.khong.workbench.quarkus.resource;

import dev.khong.workbench.quarkus.ApiException;
import dev.khong.workbench.quarkus.WorkbenchConfig;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.ApplicationRecord;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.UploadEvidenceResponse;
import dev.khong.workbench.quarkus.service.WorkbenchService;
import jakarta.inject.Inject;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.HttpHeaders;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import java.io.IOException;
import java.nio.file.Files;
import java.util.List;

@Path("/api")
public class ApplicationsResource {

    @Inject
    WorkbenchService service;

    @Inject
    WorkbenchConfig config;

    @POST
    @Path("/apply")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    @Produces(MediaType.APPLICATION_JSON)
    public Response apply(
            @RestForm("jobId") String jobId,
            @RestForm("company") String company,
            @RestForm("role") String role,
            @RestForm("via") String via,
            @RestForm("appliedDate") String appliedDate,
            @RestForm("url") String url,
            @RestForm("scoreLabel") String scoreLabel,
            @RestForm("status") String status,
            @RestForm("notes") String notes,
            @RestForm("evidence") List<FileUpload> evidence
    ) {
        ApplicationRecord created = service.applyAndStoreEvidence(
                jobId, company, role, via, appliedDate, url, scoreLabel, status, notes, evidence
        );
        return Response.status(Response.Status.CREATED).entity(created).build();
    }

    @POST
    @Path("/applications/{id}/evidence")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    @Produces(MediaType.APPLICATION_JSON)
    public Response uploadEvidence(
            @PathParam("id") long id,
            @RestForm("files") List<FileUpload> files
    ) {
        return Response.status(Response.Status.CREATED)
                .entity(new UploadEvidenceResponse(id, service.uploadEvidence(id, files)))
                .build();
    }

    @GET
    @Path("/applications/{id}/evidence/{filename}")
    public Response downloadEvidence(
            @PathParam("id") long id,
            @PathParam("filename") String filename
    ) {
        if (id < 1) {
            throw new ApiException(400, "INVALID_APPLICATION_ID", "Invalid application ID");
        }
        String ext = service.validateEvidenceDownload(filename);
        java.nio.file.Path appDir = config.resolvedDataDir().resolve("evidence").resolve(String.valueOf(id)).normalize();
        java.nio.file.Path filePath = appDir.resolve(filename).normalize();
        if (!filePath.startsWith(appDir) || !Files.exists(filePath)) {
            throw new ApiException(404, "EVIDENCE_NOT_FOUND", "Evidence file not found");
        }
        try {
            byte[] bytes = Files.readAllBytes(filePath);
            String mime = WorkbenchService.MIME_BY_EXT.getOrDefault(ext, MediaType.APPLICATION_OCTET_STREAM);
            return Response.ok(bytes)
                    .header(HttpHeaders.CONTENT_TYPE, mime)
                    .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"" + filename + "\"")
                    .build();
        } catch (IOException ex) {
            throw new ApiException(500, "EVIDENCE_READ_ERROR", "Failed to read evidence file: " + ex.getMessage());
        }
    }
}
