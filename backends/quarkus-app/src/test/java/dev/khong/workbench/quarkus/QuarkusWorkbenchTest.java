package dev.khong.workbench.quarkus;

import io.quarkus.test.common.http.TestHTTPResource;
import io.quarkus.test.junit.QuarkusTest;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.net.URL;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

@QuarkusTest
class QuarkusWorkbenchTest {

    @TestHTTPResource
    URL baseUrl;

    private final HttpClient http = HttpClient.newHttpClient();

    @Test
    void healthScoringAndAddDuplicateFlow() throws Exception {
        String base = baseUrl.toString().replaceAll("/$", "");

        HttpResponse<String> live = http.send(
                HttpRequest.newBuilder(URI.create(base + "/health/live")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, live.statusCode());
        assertTrue(live.body().contains("\"status\":\"UP\""));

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

        String uniqueUrl = "https://careers.example.com/roles/quarkus-it-" + System.nanoTime();
        String addJson = """
                {
                  "url": "%s",
                  "company": "Quarkus Test Co",
                  "role": "Graduate SRE",
                  "location": "Tech Park, Metro City"
                }
                """.formatted(uniqueUrl);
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
