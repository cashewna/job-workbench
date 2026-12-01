package dev.khong.workbench.quarkus.resource;

import dev.khong.workbench.quarkus.WorkbenchConfig;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.ErrorResponse;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.HealthLiveResponse;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.HealthReadyResponse;
import dev.khong.workbench.quarkus.repo.WorkbenchRepository;
import jakarta.inject.Inject;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;

@Path("/health")
@Produces(MediaType.APPLICATION_JSON)
public class HealthResource {

    @Inject
    WorkbenchRepository repo;

    @Inject
    WorkbenchConfig config;

    @GET
    @Path("/live")
    public HealthLiveResponse live() {
        return new HealthLiveResponse("UP");
    }

    @GET
    @Path("/ready")
    public Response ready() {
        try {
            repo.ping();
            return Response.ok(new HealthReadyResponse("UP", "ok", config.runtimeName())).build();
        } catch (Exception ex) {
            return Response.status(Response.Status.SERVICE_UNAVAILABLE)
                    .entity(new ErrorResponse(ex.getMessage(), "DB_NOT_READY"))
                    .build();
        }
    }
}
