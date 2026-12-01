package dev.khong.workbench.domain;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class TypstAndExportTest {

    @Test
    void typstBuilderEscapesAndRendersRowsAndImages() {
        assertEquals(3 * 1024 * 1024, TypstEffortBuilder.MAX_WORKFORCE_BYTES);
        assertEquals("\\#1 \\$100 \\*bold\\* a\\/\\/b", TypstEffortBuilder.escapeTypst("#1 $100 *bold* a//b"));

        EffortReport report = new EffortReport(
                "2026-11-01",
                "2026-11-30",
                "2026-12-01",
                1,
                1,
                0,
                List.of(new EffortRow(
                        62,
                        "2026-11-21",
                        "status-log",
                        "Acme #1 & Co",
                        "Graduate Developer [Full time]",
                        "applied",
                        "seek.com.au",
                        "REQ-42",
                        "https://www.seek.com.au/job/95257509",
                        List.of("01-confirm.png", "02-receipt.pdf")
                ))
        );

        String withImages = TypstEffortBuilder.buildEffortTypstSource(report, true, "Alex Rivera", "Metro City · alex@example.com");
        assertTrue(withImages.contains("Job Search Activity & Evidence Report"));
        assertTrue(withImages.contains("Acme \\#1 & Co"));
        assertTrue(withImages.contains("#image(\"/data/evidence/62/01-confirm.png\""));
        assertTrue(withImages.contains("02-receipt.pdf"));

        WorkbenchProfile.ReportPreset auPreset = new WorkbenchProfile.ReportPreset(
                "workforce-au",
                "Workforce Australia Job Search Effort",
                "Workforce Australia - Job Search Effort Evidence",
                "Workforce Australia PBAS Evidence",
                3 * 1024 * 1024,
                "AU"
        );
        String listOnly = TypstEffortBuilder.buildEffortTypstSource(report, false, "Jordan Lee", "North District · jordan@example.com", auPreset);
        assertTrue(listOnly.contains("Workforce Australia - Job Search Effort Evidence"));
        assertFalse(listOnly.contains("#image("));
        assertTrue(listOnly.contains("Submitted Job Applications"));

        EffortReport empty = new EffortReport("2026-11-01", "2026-11-30", "2026-12-01", 0, 0, 0, List.of());
        String emptySrc = TypstEffortBuilder.buildEffortTypstSource(empty, true, "Alex Rivera", "contact");
        assertTrue(emptySrc.contains("No submitted applications recorded in this period (2026-11-01 to 2026-11-30)."));
    }

    @Test
    void markdownAndCsvExportersFormatSafely() {
        String md = MarkdownCsvExporter.toTrackerMarkdown(List.of(
                new MarkdownCsvExporter.TrackerRowView(
                        1, "2026-11-04", "Acme | Co", "Graduate Engineer", "4.2/5", "Applied", "✅", "-", "Ref REQ-1", "https://www.seek.com.au/job/1"
                )
        ));
        assertTrue(md.contains("| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |"));
        assertTrue(md.contains("| 1 | 2026-11-04 | Acme / Co | Graduate Engineer | 4.2/5 | Applied | ✅ | - | Ref REQ-1 | [seek.com.au](https://www.seek.com.au/job/1) |"));

        String csv = MarkdownCsvExporter.toJobsCsv(List.of(
                new CatalogJob(
                        "seek-1", "Tech", "Acme, \"Pty\" Ltd", "Junior Dev", "Northside, Metro City",
                        true, true, "Full time", "$80k", "Posted 2026-11-29", "2026-11-29", "",
                        false, true, 5.0, 4.6, false, 4.8, "Tech", "agy", "Line1\nLine2",
                        "Todo", null, null, List.of(new JobLink("SEEK", "SEEK", "https://www.seek.com.au/job/1"))
                )
        ));
        assertTrue(csv.startsWith("id,sector,company,role,"));
        assertTrue(csv.contains("\"Acme, \"\"Pty\"\" Ltd\""));
        assertTrue(csv.contains(",Line1 Line2\n"));
    }
}
