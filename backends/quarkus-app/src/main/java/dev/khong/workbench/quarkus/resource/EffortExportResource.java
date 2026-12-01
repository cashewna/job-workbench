package dev.khong.workbench.quarkus.resource;

import dev.khong.workbench.domain.MarkdownCsvExporter;
import dev.khong.workbench.quarkus.ApiException;
import dev.khong.workbench.quarkus.WorkbenchConfig;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.CompileEffortPdfRequest;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.EffortPdfResponse;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.EffortReportResponse;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.ProfileResponse;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.ProfileSettingsUpdateRequest;
import dev.khong.workbench.quarkus.repo.WorkbenchRepository;
import dev.khong.workbench.quarkus.service.WorkbenchService;
import jakarta.inject.Inject;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.PUT;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.QueryParam;
import jakarta.ws.rs.core.HttpHeaders;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;

import java.io.IOException;
import java.nio.file.Files;
import java.util.regex.Pattern;

@Path("/api")
public class EffortExportResource {

    private static final Pattern EFFORT_PDF_RE =
            Pattern.compile("^job-search-effort-[a-zA-Z0-9._-]+\\.pdf$");

    @Inject
    WorkbenchService service;

    @Inject
    WorkbenchRepository repo;

    @Inject
    WorkbenchConfig config;

    @GET
    @Path("/effort")
    @Produces(MediaType.APPLICATION_JSON)
    public EffortReportResponse getEffort(
            @QueryParam("from") String from,
            @QueryParam("to") String to
    ) {
        return service.toEffortResponse(service.buildEffort(from, to));
    }

    @POST
    @Path("/effort-pdf")
    @Consumes(MediaType.APPLICATION_JSON)
    @Produces(MediaType.APPLICATION_JSON)
    public EffortPdfResponse compileEffortPdf(CompileEffortPdfRequest req) {
        String from = req == null ? null : req.from();
        String to = req == null ? null : req.to();
        boolean listOnly = req != null && Boolean.TRUE.equals(req.listOnly());
        return service.compileEffortPdf(from, to, listOnly);
    }

    @GET
    @Path("/effort-pdf/{filename}")
    @Produces("application/pdf")
    public Response downloadEffortPdf(@PathParam("filename") String filename) {
        if (filename == null || !EFFORT_PDF_RE.matcher(filename).matches()) {
            throw new ApiException(404, "PDF_NOT_FOUND", "Effort PDF not found");
        }
        java.nio.file.Path outDir = config.resolvedDataDir().resolve("output").resolve("workforce-australia").normalize();
        java.nio.file.Path filePath = outDir.resolve(filename).normalize();
        if (!filePath.startsWith(outDir) || !Files.exists(filePath)) {
            throw new ApiException(404, "PDF_NOT_FOUND", "Effort PDF not found");
        }
        return readPdfResponse(filePath, filename, "PDF_NOT_FOUND");
    }

    @GET
    @Path("/profile")
    @Produces(MediaType.APPLICATION_JSON)
    public ProfileResponse getProfile() {
        return service.getProfile();
    }

    @PUT
    @Path("/profile/settings")
    @Consumes(MediaType.APPLICATION_JSON)
    @Produces(MediaType.APPLICATION_JSON)
    public ProfileResponse updateProfileSettings(ProfileSettingsUpdateRequest req) {
        return service.updateProfileSettings(req);
    }

    @GET
    @Path("/resumes/{filename}")
    @Produces("application/pdf")
    public Response downloadResume(@PathParam("filename") String filename) {
        java.nio.file.Path filePath = service.resolveResumePath(filename);
        if (filePath == null || !Files.exists(filePath)) {
            throw new ApiException(404, "RESUME_NOT_FOUND", "Resume PDF not found");
        }
        return readPdfResponse(filePath, filename, "RESUME_NOT_FOUND");
    }

    @GET
    @Path("/export/tracker.md")
    @Produces("text/markdown; charset=utf-8")
    public Response exportTrackerMarkdown() {
        String md = MarkdownCsvExporter.toTrackerMarkdown(repo.getTrackerRowsForExport());
        return Response.ok(md)
                .header(HttpHeaders.CONTENT_TYPE, "text/markdown; charset=utf-8")
                .build();
    }

    @GET
    @Path("/export/jobs.csv")
    @Produces("text/csv; charset=utf-8")
    public Response exportJobsCsv() {
        String todayIso = config.effectiveTodayIso(null);
        String csv = MarkdownCsvExporter.toJobsCsv(repo.loadActiveCatalog(todayIso).jobs());
        return Response.ok(csv)
                .header(HttpHeaders.CONTENT_TYPE, "text/csv; charset=utf-8")
                .build();
    }

    private Response readPdfResponse(java.nio.file.Path filePath, String filename, String errorCode) {
        try {
            byte[] bytes = Files.readAllBytes(filePath);
            return Response.ok(bytes)
                    .header(HttpHeaders.CONTENT_TYPE, "application/pdf")
                    .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"" + filename + "\"")
                    .build();
        } catch (IOException ex) {
            throw new ApiException(500, errorCode, "Failed to read PDF: " + ex.getMessage());
        }
    }
}
