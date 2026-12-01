package dev.khong.workbench.quarkus;

import dev.khong.workbench.domain.ProfileLoader;
import dev.khong.workbench.domain.WorkbenchProfile;
import jakarta.enterprise.context.ApplicationScoped;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import java.nio.file.Path;
import java.time.LocalDate;
import java.util.Optional;

@ApplicationScoped
public class WorkbenchConfig {

    @ConfigProperty(name = "workbench.data-dir", defaultValue = "./data")
    String dataDir;

    @ConfigProperty(name = "workbench.profile-dir")
    Optional<String> profileDir;

    @ConfigProperty(name = "workbench.seek-base-url", defaultValue = "https://au.seek.com/api/jobsearch/v5/search")
    String seekBaseUrl;

    @ConfigProperty(name = "workbench.today")
    Optional<String> today;

    @ConfigProperty(name = "workbench.runtime-name", defaultValue = "quarkus-jvm")
    String runtimeName;

    private volatile WorkbenchProfile cachedProfile;

    public Path resolvedDataDir() {
        return Path.of(dataDir).toAbsolutePath().normalize();
    }

    public Path resolvedProfileDir() {
        if (profileDir == null || profileDir.isEmpty()) return null;
        String trimmed = profileDir.get().trim();
        return trimmed.isEmpty() ? null : Path.of(trimmed).toAbsolutePath().normalize();
    }

    public WorkbenchProfile workbenchProfile() {
        WorkbenchProfile p = cachedProfile;
        if (p == null) {
            p = ProfileLoader.load(resolvedProfileDir());
            cachedProfile = p;
        }
        return p;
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
