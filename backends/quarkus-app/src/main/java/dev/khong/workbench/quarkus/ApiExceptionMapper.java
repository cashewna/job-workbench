package dev.khong.workbench.quarkus;

import dev.khong.workbench.quarkus.dto.WorkbenchDtos.ErrorResponse;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.ext.ExceptionMapper;
import jakarta.ws.rs.ext.Provider;

@Provider
public class ApiExceptionMapper implements ExceptionMapper<ApiException> {

    @Override
    public Response toResponse(ApiException ex) {
        return Response.status(ex.getStatus())
                .type(MediaType.APPLICATION_JSON)
                .entity(new ErrorResponse(ex.getMessage(), ex.getCode()))
                .build();
    }
}
