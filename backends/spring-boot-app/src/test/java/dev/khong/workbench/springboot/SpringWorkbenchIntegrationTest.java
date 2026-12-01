package dev.khong.workbench.springboot;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class SpringWorkbenchIntegrationTest {

    @TempDir
    static Path tempDir;

    @DynamicPropertySource
    static void overrideProps(DynamicPropertyRegistry registry) throws Exception {
        Path dbFile = tempDir.resolve("workbench.db");
        Path dataDir = tempDir.resolve("data");
        Files.createDirectories(dataDir.resolve("resumes"));
        registry.add("spring.datasource.url", () -> "jdbc:sqlite:" + dbFile + "?journal_mode=WAL&busy_timeout=5000&foreign_keys=on&synchronous=NORMAL");
        registry.add("workbench.data-dir", dataDir::toString);
        registry.add("workbench.today", () -> "2026-12-01");
        registry.add("workbench.runtime-name", () -> "spring-boot-jvm");
    }

    @LocalServerPort
    int port;

    private final HttpClient http = HttpClient.newHttpClient();

    @Test
    void healthScoringAndAddDuplicateFlow() throws Exception {
        String base = "http://127.0.0.1:" + port;

        HttpResponse<String> ready = http.send(
                HttpRequest.newBuilder(URI.create(base + "/health/ready")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, ready.statusCode());
        assertTrue(ready.body().contains("\"db\":\"ok\""));

        String scoreBody = """
                {
                  "todayIso": "2026-12-01",
                  "jobs": [
                    {
                      "url": "https://www.seek.com.au/job/96128691",
                      "portal": "SEEK",
                      "seekId": "96128691",
                      "company": "Northstar Systems",
                      "role": "Graduate Software Engineer",
                      "location": "Northside, Metro City",
                      "workType": "Full time",
                      "posted": "2026-11-29",
                      "intel": { "teaser": "Java and TypeScript role." }
                    }
                  ]
                }
                """;
        HttpResponse<String> scored = http.send(
                HttpRequest.newBuilder(URI.create(base + "/api/jobs/score"))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(scoreBody))
                        .build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, scored.statusCode());
        assertTrue(scored.body().contains("\"locScore\":5.0"));

        String addJson = """
                {
                  "url": "https://careers.example.com/roles/spring-it-test",
                  "company": "Spring Test Co",
                  "role": "Graduate SRE",
                  "location": "Tech Park, Metro City"
                }
                """;
        HttpResponse<String> created = http.send(
                HttpRequest.newBuilder(URI.create(base + "/api/jobs/add"))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(addJson))
                        .build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(201, created.statusCode());

        HttpResponse<String> dup = http.send(
                HttpRequest.newBuilder(URI.create(base + "/api/jobs/add"))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(addJson))
                        .build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(409, dup.statusCode());
        assertTrue(dup.body().contains("DUPLICATE_JOB"));

        HttpResponse<String> profileRes = http.send(
                HttpRequest.newBuilder(URI.create(base + "/api/profile")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, profileRes.statusCode());
        assertTrue(profileRes.body().contains("\"profileId\":\"example\""));

        HttpResponse<String> updatedProfile = http.send(
                HttpRequest.newBuilder(URI.create(base + "/api/profile/settings"))
                        .header("Content-Type", "application/json")
                        .PUT(HttpRequest.BodyPublishers.ofString("""
                                {"homeLabel":"North Corridor","candidateName":"Taylor Kim"}
                                """))
                        .build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, updatedProfile.statusCode());
        assertTrue(updatedProfile.body().contains("\"homeLabel\":\"North Corridor\""));
        assertTrue(updatedProfile.body().contains("\"fullName\":\"Taylor Kim\""));
    }
}
