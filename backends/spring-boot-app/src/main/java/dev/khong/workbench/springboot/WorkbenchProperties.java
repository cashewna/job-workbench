package dev.khong.workbench.springboot;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.nio.file.Path;
import java.time.LocalDate;

@ConfigurationProperties(prefix = "workbench")
public class WorkbenchProperties {

    private String dataDir = "./data";
    private String seekBaseUrl = "https://au.seek.com/api/jobsearch/v5/search";
    private String today = "";
    private String runtimeName = "spring-boot-jvm";

    public String getDataDir() {
        return dataDir;
    }

    public void setDataDir(String dataDir) {
        this.dataDir = dataDir;
    }

    public Path resolvedDataDir() {
        return Path.of(dataDir).toAbsolutePath().normalize();
    }

    public String getSeekBaseUrl() {
        return seekBaseUrl;
    }

    public void setSeekBaseUrl(String seekBaseUrl) {
        this.seekBaseUrl = seekBaseUrl;
    }

    public String getToday() {
        return today;
    }

    public void setToday(String today) {
        this.today = today;
    }

    public String effectiveTodayIso(String override) {
        if (override != null && override.trim().matches("\\d{4}-\\d{2}-\\d{2}")) {
            return override.trim();
        }
        if (today != null && today.trim().matches("\\d{4}-\\d{2}-\\d{2}")) {
            return today.trim();
        }
        return LocalDate.now().toString();
    }

    public String getRuntimeName() {
        return runtimeName;
    }

    public void setRuntimeName(String runtimeName) {
        this.runtimeName = runtimeName;
    }
}
