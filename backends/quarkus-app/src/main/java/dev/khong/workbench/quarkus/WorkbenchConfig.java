package dev.khong.workbench.quarkus;

import jakarta.enterprise.context.ApplicationScoped;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import java.nio.file.Path;
import java.time.LocalDate;
import java.util.Optional;

@ApplicationScoped
public class WorkbenchConfig {

    @ConfigProperty(name = "workbench.data-dir", defaultValue = "./data")
    String dataDir;

    @ConfigProperty(name = "workbench.seek-base-url", defaultValue = "https://au.seek.com/api/jobsearch/v5/search")
    String seekBaseUrl;

    @ConfigProperty(name = "workbench.today")
    Optional<String> today;

    @ConfigProperty(name = "workbench.runtime-name", defaultValue = "quarkus-jvm")
    String runtimeName;

    public Path resolvedDataDir() {
        return Path.of(dataDir).toAbsolutePath().normalize();
    }

    public String seekBaseUrl() {
        return seekBaseUrl;
    }

    public String runtimeName() {
        return runtimeName;
    }

    public String effectiveTodayIso(String override) {
        if (override != null && override.trim().matches("\\d{4}-\\d{2}-\\d{2}")) {
            return override.trim();
        }
        if (today != null && today.isPresent()) {
            String t = today.get().trim();
            if (t.matches("\\d{4}-\\d{2}-\\d{2}")) {
                return t;
            }
        }
        return LocalDate.now().toString();
    }
}
