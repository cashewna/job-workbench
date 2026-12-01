package dev.khong.workbench.springboot.controller;

import dev.khong.workbench.springboot.WorkbenchProperties;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ErrorResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.HealthLiveResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.HealthReadyResponse;
import dev.khong.workbench.springboot.repo.WorkbenchRepository;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {

    private final WorkbenchRepository repo;
    private final WorkbenchProperties props;

    public HealthController(WorkbenchRepository repo, WorkbenchProperties props) {
        this.repo = repo;
        this.props = props;
    }

    @GetMapping("/health/live")
    public HealthLiveResponse live() {
        return new HealthLiveResponse("UP");
    }

    @GetMapping("/health/ready")
    public ResponseEntity<?> ready() {
        try {
            repo.ping();
            return ResponseEntity.ok(new HealthReadyResponse("UP", "ok", props.getRuntimeName()));
        } catch (Exception ex) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(new ErrorResponse(ex.getMessage(), "DB_NOT_READY"));
        }
    }
}
