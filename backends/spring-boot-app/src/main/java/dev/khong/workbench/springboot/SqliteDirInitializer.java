package dev.khong.workbench.springboot;

import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;

import java.nio.file.Files;
import java.nio.file.Path;

/** Ensures the parent directory of the SQLite database file exists before DataSource/Flyway startup. */
public class SqliteDirInitializer implements ApplicationContextInitializer<ConfigurableApplicationContext> {
    @Override
    public void initialize(ConfigurableApplicationContext ctx) {
        String url = ctx.getEnvironment().getProperty("spring.datasource.url", "");
        if (!url.startsWith("jdbc:sqlite:")) return;
        String pathPart = url.substring("jdbc:sqlite:".length());
        int q = pathPart.indexOf('?');
        if (q >= 0) pathPart = pathPart.substring(0, q);
        if (pathPart.isBlank() || pathPart.startsWith(":")) return;
        try {
            Path parent = Path.of(pathPart).toAbsolutePath().normalize().getParent();
            if (parent != null) {
                Files.createDirectories(parent);
            }
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to create SQLite parent directory for " + pathPart, ex);
        }
    }
}
