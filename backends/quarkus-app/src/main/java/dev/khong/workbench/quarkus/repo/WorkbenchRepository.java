package dev.khong.workbench.quarkus.repo;

import dev.khong.workbench.domain.CatalogCounts;
import dev.khong.workbench.domain.CatalogJob;
import dev.khong.workbench.domain.EffortReport;
import dev.khong.workbench.domain.EffortRow;
import dev.khong.workbench.domain.JdIntel;
import dev.khong.workbench.domain.JobInput;
import dev.khong.workbench.domain.JobLink;
import dev.khong.workbench.domain.MarkdownCsvExporter;
import dev.khong.workbench.domain.NormalizedUrl;
import dev.khong.workbench.domain.ScoredJob;
import dev.khong.workbench.domain.SeekApiMapper;
import dev.khong.workbench.domain.SeekJobMetadata;
import dev.khong.workbench.domain.TrackerMatch;
import dev.khong.workbench.domain.TriageEngine;
import dev.khong.workbench.domain.UrlCanonicalizer;
import dev.khong.workbench.domain.WorkbenchProfile;
import dev.khong.workbench.quarkus.WorkbenchConfig;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.ApplicationRecord;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.EvidenceFile;
import dev.khong.workbench.quarkus.dto.WorkbenchDtos.ScrapeRunReceipt;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

import javax.sql.DataSource;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@ApplicationScoped
public class WorkbenchRepository {

    private static final TypeReference<List<String>> LIST_STRING_TYPE = new TypeReference<>() {};
    private static final Pattern REF_PATTERN = Pattern.compile("\\bRef:\\s*([^\\s;|]+)");

    private static final Comparator<CatalogJob> CATALOG_COMPARATOR = Comparator
            .comparing((CatalogJob j) -> "Skip".equals(j.triageStatus()) ? 1 : 0)
            .thenComparing(Comparator.comparingDouble(CatalogJob::rating).reversed())
            .thenComparing(Comparator.comparingDouble(CatalogJob::locScore).reversed())
            .thenComparing(Comparator.comparingDouble(CatalogJob::fitScore).reversed())
            .thenComparing(CatalogJob::company);

    public record ActiveCatalogData(CatalogCounts counts, List<CatalogJob> jobs, int monthApplied) {}

    public record AddJobParams(
            String url,
            String canonicalUrl,
            String portal,
            String linkLabel,
            String externalId,
            String company,
            String role,
            String location,
            String workType,
            String postedDate,
            String closesDate,
            String rawMeta,
            JdIntel intel
    ) {}

    @Inject
    DataSource ds;

    @Inject
    ObjectMapper json;

    @Inject
    WorkbenchConfig config;

    public void ping() {
        try (Connection conn = ds.getConnection();
             PreparedStatement ps = conn.prepareStatement("SELECT 1");
             ResultSet rs = ps.executeQuery()) {
            if (!rs.next()) throw new SQLException("SELECT 1 returned no rows");
        } catch (SQLException ex) {
            throw new IllegalStateException("DB ping failed: " + ex.getMessage(), ex);
        }
    }

    public ActiveCatalogData loadActiveCatalog(String todayIso) {
        List<RawJobRow> jobRows = new ArrayList<>();
        Map<String, List<JobLink>> linksByJob = new HashMap<>();
        Map<String, TrackerMatch> appByJobId = new HashMap<>();
        Map<String, TrackerMatch> appByUrl = new HashMap<>();
        Map<String, TrackerMatch> appBySeek = new HashMap<>();
        Map<String, TrackerMatch> appByWfa = new HashMap<>();
        Map<String, TrackerMatch> appByCr = new HashMap<>();
        String monthPrefix = todayIso.substring(0, 7);
        int monthApplied = 0;

        try (Connection conn = ds.getConnection()) {
            try (PreparedStatement ps = conn.prepareStatement("""
                    SELECT j.*,
                           i.salary_label, i.teaser, i.bullet_points_json, i.classification,
                           i.subclassification, i.work_arrangement, i.location_label,
                           i.resolved_loc_ovr, i.fit_score_ovr, i.oferta_score,
                           i.jd_summary, i.closed, i.licence_risk_ovr, i.source AS intel_source
                    FROM jobs j
                    LEFT JOIN job_intel i ON i.job_id = j.id
                    WHERE COALESCE(i.closed, 0) = 0
                    """);
                 ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    jobRows.add(mapRawJobRow(rs));
                }
            }

            try (PreparedStatement ps = conn.prepareStatement("SELECT job_id, label, portal, url FROM job_links ORDER BY id ASC");
                 ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String jobId = rs.getString("job_id");
                    linksByJob.computeIfAbsent(jobId, _ -> new ArrayList<>())
                            .add(new JobLink(rs.getString("label"), rs.getString("portal"), rs.getString("url")));
                }
            }

            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT id, job_id, company, role, score_label, status, url, applied_date FROM applications ORDER BY id DESC");
                 ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String appliedDate = nonNull(rs.getString("applied_date"));
                    if (appliedDate.startsWith(monthPrefix)) {
                        monthApplied++;
                    }
                    TrackerMatch tm = new TrackerMatch(
                            rs.getInt("id"),
                            nonNull(rs.getString("company")),
                            nonNull(rs.getString("role")),
                            nonNull(rs.getString("score_label")),
                            nonNull(rs.getString("status")),
                            nonNull(rs.getString("url"))
                    );
                    String jid = rs.getString("job_id");
                    if (jid != null && !jid.isEmpty()) appByJobId.putIfAbsent(jid, tm);
                    if (!tm.url().isEmpty()) {
                        appByUrl.putIfAbsent(UrlCanonicalizer.stripTrailingSlash(tm.url()), tm);
                        appByUrl.putIfAbsent(UrlCanonicalizer.stripQueryAndTrailingSlash(tm.url()), tm);
                        NormalizedUrl norm = UrlCanonicalizer.normalizeSeekUrl(tm.url());
                        if (norm.seekId() != null) appBySeek.putIfAbsent(norm.seekId(), tm);
                        String wfa = UrlCanonicalizer.extractWfaId(tm.url());
                        if (wfa != null) appByWfa.putIfAbsent(wfa, tm);
                    }
                    appByCr.putIfAbsent(UrlCanonicalizer.normKey(tm.company(), tm.role()), tm);
                }
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Failed to load active catalog: " + ex.getMessage(), ex);
        }

        List<CatalogJob> jobs = new ArrayList<>(jobRows.size());
        int freshCount = 0;
        int techCount = 0;
        int officeAdminCount = 0;
        int retailCount = 0;
        int otherCount = 0;
        int hillsCount = 0;
        int metroCbdCount = 0;
        int urgentCount = 0;

        for (RawJobRow jr : jobRows) {
            List<JobLink> links = linksByJob.getOrDefault(
                    jr.id(),
                    List.of(new JobLink(jr.portal(), jr.portal(), jr.canonicalUrl()))
            );
            JobInput input = new JobInput(
                    jr.canonicalUrl(),
                    jr.canonicalUrl(),
                    jr.portal(),
                    links.getFirst().label(),
                    "SEEK".equals(jr.portal()) ? jr.externalId() : null,
                    jr.company(),
                    jr.role(),
                    jr.locationRaw(),
                    jr.workType(),
                    jr.postedDate(),
                    jr.closesDate(),
                    jr.rawMeta(),
                    jr.triageStatus()
            );
            ScoredJob scored = TriageEngine.classifyAndScore(input, todayIso, jr.intel(), config.workbenchProfile());

            TrackerMatch tr = appByJobId.get(jr.id());
            if (tr == null) tr = appByUrl.get(UrlCanonicalizer.stripTrailingSlash(jr.canonicalUrl()));
            if (tr == null) tr = appByUrl.get(UrlCanonicalizer.stripQueryAndTrailingSlash(jr.canonicalUrl()));
            if (tr == null && input.seekId() != null) tr = appBySeek.get(input.seekId());
            if (tr == null) {
                String wfa = UrlCanonicalizer.extractWfaId(jr.canonicalUrl());
                if (wfa != null) tr = appByWfa.get(wfa);
            }
            if (tr == null) tr = appByCr.get(UrlCanonicalizer.normKey(jr.company(), jr.role()));

            CatalogJob rec = new CatalogJob(
                    jr.id(),
                    scored.sector(),
                    jr.company(),
                    jr.role(),
                    scored.resolvedLocation(),
                    scored.hills(),
                    scored.metroCbd(),
                    jr.workType().isEmpty() ? "Not specified" : jr.workType(),
                    scored.salary(),
                    scored.timing(),
                    jr.postedDate(),
                    jr.closesDate(),
                    scored.urgent(),
                    scored.fresh(),
                    scored.locScore(),
                    scored.fitScore(),
                    scored.licenceRisk(),
                    scored.rating(),
                    scored.resumeTrack(),
                    scored.clMode(),
                    scored.note(),
                    jr.triageStatus(),
                    tr != null ? tr.num() : null,
                    tr != null ? tr.status() : null,
                    List.copyOf(links)
            );
            jobs.add(rec);

            if (rec.fresh()) freshCount++;
            switch (rec.sector()) {
                case "Tech" -> techCount++;
                case "Office Admin" -> officeAdminCount++;
                case "Retail" -> retailCount++;
                case "Other" -> otherCount++;
                default -> {}
            }
            if (rec.hills()) hillsCount++;
            if (rec.metroCbd()) metroCbdCount++;
            if (rec.urgent()) urgentCount++;
        }

        jobs.sort(CATALOG_COMPARATOR);
        return new ActiveCatalogData(
                new CatalogCounts(jobs.size(), freshCount, techCount, officeAdminCount, retailCount, otherCount, hillsCount, metroCbdCount, urgentCount),
                jobs,
                monthApplied
        );
    }

    public CatalogJob getJobRecordById(String jobId, String todayIso) {
        try (Connection conn = ds.getConnection()) {
            return getJobRecordById(conn, jobId, todayIso);
        } catch (SQLException ex) {
            throw new IllegalStateException("Failed to load job " + jobId + ": " + ex.getMessage(), ex);
        }
    }

    private CatalogJob getJobRecordById(Connection conn, String jobId, String todayIso) throws SQLException {
        RawJobRow jr = null;
        try (PreparedStatement ps = conn.prepareStatement("""
                SELECT j.*,
                       i.salary_label, i.teaser, i.bullet_points_json, i.classification,
                       i.subclassification, i.work_arrangement, i.location_label,
                       i.resolved_loc_ovr, i.fit_score_ovr, i.oferta_score,
                       i.jd_summary, i.closed, i.licence_risk_ovr, i.source AS intel_source
                FROM jobs j
                LEFT JOIN job_intel i ON i.job_id = j.id
                WHERE j.id = ?
                """)) {
            ps.setString(1, jobId);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) jr = mapRawJobRow(rs);
            }
        }
        if (jr == null) return null;

        List<JobLink> links = new ArrayList<>();
        try (PreparedStatement ps = conn.prepareStatement("SELECT label, portal, url FROM job_links WHERE job_id = ? ORDER BY id ASC")) {
            ps.setString(1, jobId);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    links.add(new JobLink(rs.getString("label"), rs.getString("portal"), rs.getString("url")));
                }
            }
        }
        if (links.isEmpty()) {
            links = List.of(new JobLink(jr.portal(), jr.portal(), jr.canonicalUrl()));
        }

        JobInput input = new JobInput(
                jr.canonicalUrl(),
                jr.canonicalUrl(),
                jr.portal(),
                links.getFirst().label(),
                "SEEK".equals(jr.portal()) ? jr.externalId() : null,
                jr.company(),
                jr.role(),
                jr.locationRaw(),
                jr.workType(),
                jr.postedDate(),
                jr.closesDate(),
                jr.rawMeta(),
                jr.triageStatus()
        );
        ScoredJob scored = TriageEngine.classifyAndScore(input, todayIso, jr.intel(), config.workbenchProfile());

        TrackerMatch tr = null;
        try (PreparedStatement ps = conn.prepareStatement(
                "SELECT id, company, role, score_label, status, url FROM applications WHERE job_id = ? ORDER BY id DESC LIMIT 1")) {
            ps.setString(1, jobId);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    tr = new TrackerMatch(
                            rs.getInt("id"),
                            nonNull(rs.getString("company")),
                            nonNull(rs.getString("role")),
                            nonNull(rs.getString("score_label")),
                            nonNull(rs.getString("status")),
                            nonNull(rs.getString("url"))
                    );
                }
            }
        }

        return new CatalogJob(
                jobId,
                scored.sector(),
                jr.company(),
                jr.role(),
                scored.resolvedLocation(),
                scored.hills(),
                scored.metroCbd(),
                jr.workType().isEmpty() ? "Not specified" : jr.workType(),
                scored.salary(),
                scored.timing(),
                jr.postedDate(),
                jr.closesDate(),
                scored.urgent(),
                scored.fresh(),
                scored.locScore(),
                scored.fitScore(),
                scored.licenceRisk(),
                scored.rating(),
                scored.resumeTrack(),
                scored.clMode(),
                scored.note(),
                jr.triageStatus(),
                tr != null ? tr.num() : null,
                tr != null ? tr.status() : null,
                List.copyOf(links)
        );
    }

    public String findDuplicateJobId(String canonicalUrl, String portal, String externalId) {
        try (Connection conn = ds.getConnection()) {
            return findDuplicateJobId(conn, canonicalUrl, portal, externalId);
        } catch (SQLException ex) {
            throw new IllegalStateException("Duplicate lookup failed: " + ex.getMessage(), ex);
        }
    }

    private String findDuplicateJobId(Connection conn, String canonicalUrl, String portal, String externalId) throws SQLException {
        try (PreparedStatement ps = conn.prepareStatement("SELECT id FROM jobs WHERE canonical_url = ? LIMIT 1")) {
            ps.setString(1, canonicalUrl);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) return rs.getString(1);
            }
        }
        if (externalId != null && !externalId.isEmpty()) {
            try (PreparedStatement ps = conn.prepareStatement("SELECT id FROM jobs WHERE portal = ? AND external_id = ? LIMIT 1")) {
                ps.setString(1, portal);
                ps.setString(2, externalId);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next()) return rs.getString(1);
                }
            }
        }
        return null;
    }

    public CatalogJob insertJob(AddJobParams p, String todayIso) {
        String nowIso = Instant.now().toString();
        String baseId = UrlCanonicalizer.makeJobId(
                "SEEK".equals(p.portal()) ? p.externalId() : null,
                p.portal(),
                p.canonicalUrl(),
                p.company(),
                p.role()
        );

        try (Connection conn = ds.getConnection()) {
            conn.setAutoCommit(false);
            try {
                boolean exists = false;
                try (PreparedStatement ps = conn.prepareStatement("SELECT id FROM jobs WHERE id = ?")) {
                    ps.setString(1, baseId);
                    try (ResultSet rs = ps.executeQuery()) {
                        exists = rs.next();
                    }
                }
                String id = exists ? baseId + "-" + Long.toString(System.currentTimeMillis(), 36) : baseId;
                String loc = (p.location() == null || p.location().isBlank()) ? "Sydney NSW" : p.location().trim();
                String wt = (p.workType() == null || p.workType().isBlank()) ? "Not specified" : p.workType().trim();
                String rawMeta = (p.rawMeta() != null && !p.rawMeta().isBlank())
                        ? p.rawMeta().trim()
                        : "source: " + p.linkLabel() + "; " + wt + (p.postedDate() != null && !p.postedDate().isEmpty() ? "; posted: " + p.postedDate() : "");

                try (PreparedStatement ps = conn.prepareStatement("""
                        INSERT INTO jobs (
                          id, portal, external_id, canonical_url, company, role,
                          location_raw, work_type, posted_date, closes_date, raw_meta,
                          triage_status, pipeline_stage, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Todo', 'Pending', ?, ?)
                        """)) {
                    ps.setString(1, id);
                    ps.setString(2, p.portal());
                    if (p.externalId() == null) ps.setNull(3, Types.VARCHAR);
                    else ps.setString(3, p.externalId());
                    ps.setString(4, p.canonicalUrl());
                    ps.setString(5, p.company());
                    ps.setString(6, p.role());
                    ps.setString(7, loc);
                    ps.setString(8, wt);
                    ps.setString(9, nonNull(p.postedDate()));
                    ps.setString(10, nonNull(p.closesDate()));
                    ps.setString(11, rawMeta);
                    ps.setString(12, nowIso);
                    ps.setString(13, nowIso);
                    ps.executeUpdate();
                }

                try (PreparedStatement ps = conn.prepareStatement(
                        "INSERT INTO job_links (job_id, portal, label, url, created_at) VALUES (?, ?, ?, ?, ?)")) {
                    ps.setString(1, id);
                    ps.setString(2, p.portal());
                    ps.setString(3, (p.linkLabel() == null || p.linkLabel().isBlank()) ? p.portal() : p.linkLabel());
                    ps.setString(4, p.canonicalUrl());
                    ps.setString(5, nowIso);
                    ps.executeUpdate();
                }

                if (p.intel() != null) {
                    upsertIntelRow(conn, id, p.intel(), nowIso);
                }

                conn.commit();
                conn.setAutoCommit(true);
                return getJobRecordById(conn, id, todayIso);
            } catch (Exception ex) {
                try { conn.rollback(); } catch (SQLException ignored) {}
                try { conn.setAutoCommit(true); } catch (SQLException ignored) {}
                throw ex;
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Insert job failed: " + ex.getMessage(), ex);
        }
    }

    public CatalogJob upsertIntel(String jobId, JdIntel intel, String todayIso) {
        String nowIso = Instant.now().toString();
        try (Connection conn = ds.getConnection()) {
            boolean exists;
            try (PreparedStatement ps = conn.prepareStatement("SELECT id FROM jobs WHERE id = ?")) {
                ps.setString(1, jobId);
                try (ResultSet rs = ps.executeQuery()) {
                    exists = rs.next();
                }
            }
            if (!exists) return null;

            conn.setAutoCommit(false);
            try {
                upsertIntelRow(conn, jobId, intel, nowIso);
                conn.commit();
                conn.setAutoCommit(true);
            } catch (Exception ex) {
                try { conn.rollback(); } catch (SQLException ignored) {}
                try { conn.setAutoCommit(true); } catch (SQLException ignored) {}
                throw ex;
            }
            return getJobRecordById(conn, jobId, todayIso);
        } catch (SQLException ex) {
            throw new IllegalStateException("Upsert intel failed: " + ex.getMessage(), ex);
        }
    }

    private void upsertIntelRow(Connection conn, String jobId, JdIntel intel, String nowIso) throws SQLException {
        String bulletsJson;
        try {
            bulletsJson = json.writeValueAsString(intel.safeBulletPoints());
        } catch (Exception ex) {
            bulletsJson = "[]";
        }
        try (PreparedStatement ps = conn.prepareStatement("""
                INSERT INTO job_intel (
                  job_id, salary_label, teaser, bullet_points_json, classification,
                  subclassification, work_arrangement, location_label, resolved_loc_ovr,
                  fit_score_ovr, oferta_score, jd_summary, closed, licence_risk_ovr,
                  source, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(job_id) DO UPDATE SET
                  salary_label = excluded.salary_label,
                  teaser = excluded.teaser,
                  bullet_points_json = excluded.bullet_points_json,
                  classification = excluded.classification,
                  subclassification = excluded.subclassification,
                  work_arrangement = excluded.work_arrangement,
                  location_label = excluded.location_label,
                  resolved_loc_ovr = excluded.resolved_loc_ovr,
                  fit_score_ovr = excluded.fit_score_ovr,
                  oferta_score = excluded.oferta_score,
                  jd_summary = excluded.jd_summary,
                  closed = excluded.closed,
                  licence_risk_ovr = excluded.licence_risk_ovr,
                  source = excluded.source,
                  updated_at = excluded.updated_at
                """)) {
            ps.setString(1, jobId);
            ps.setString(2, nonNull(intel.salaryLabel()));
            ps.setString(3, nonNull(intel.teaser()));
            ps.setString(4, bulletsJson);
            ps.setString(5, nonNull(intel.classification()));
            ps.setString(6, nonNull(intel.subclassification()));
            ps.setString(7, nonNull(intel.workArrangement()));
            ps.setString(8, nonNull(intel.locationLabel()));
            if (intel.resolvedLocation() == null) ps.setNull(9, Types.VARCHAR);
            else ps.setString(9, intel.resolvedLocation());
            if (intel.fitScore() == null) ps.setNull(10, Types.REAL);
            else ps.setDouble(10, intel.fitScore());
            if (intel.ofertaScore() == null) ps.setNull(11, Types.REAL);
            else ps.setDouble(11, intel.ofertaScore());
            ps.setString(12, nonNull(intel.jdSummary()));
            ps.setInt(13, intel.closed() ? 1 : 0);
            if (intel.licenceRisk() == null) ps.setNull(14, Types.INTEGER);
            else ps.setInt(14, intel.licenceRisk() ? 1 : 0);
            ps.setString(15, (intel.source() == null || intel.source().isBlank()) ? "workbench" : intel.source());
            ps.setString(16, nowIso);
            ps.executeUpdate();
        }
    }

    public String updateTriage(String jobId, String status) {
        String updatedAt = Instant.now().toString();
        try (Connection conn = ds.getConnection();
             PreparedStatement ps = conn.prepareStatement("UPDATE jobs SET triage_status = ?, updated_at = ? WHERE id = ?")) {
            ps.setString(1, status);
            ps.setString(2, updatedAt);
            ps.setString(3, jobId);
            int changed = ps.executeUpdate();
            return changed == 0 ? null : updatedAt;
        } catch (SQLException ex) {
            throw new IllegalStateException("Update triage failed: " + ex.getMessage(), ex);
        }
    }

    public Map<String, String> getNonTodoStates() {
        Map<String, String> out = new LinkedHashMap<>();
        try (Connection conn = ds.getConnection();
             PreparedStatement ps = conn.prepareStatement("SELECT id, triage_status FROM jobs WHERE triage_status != 'Todo'");
             ResultSet rs = ps.executeQuery()) {
            while (rs.next()) {
                out.put(rs.getString("id"), rs.getString("triage_status"));
            }
            return out;
        } catch (SQLException ex) {
            throw new IllegalStateException("Load state failed: " + ex.getMessage(), ex);
        }
    }

    public int updateStatesBatch(Map<String, String> statuses) {
        String updatedAt = Instant.now().toString();
        try (Connection conn = ds.getConnection()) {
            conn.setAutoCommit(false);
            try {
                int updated = 0;
                try (PreparedStatement ps = conn.prepareStatement("UPDATE jobs SET triage_status = ?, updated_at = ? WHERE id = ?")) {
                    for (Map.Entry<String, String> entry : statuses.entrySet()) {
                        ps.setString(1, entry.getValue());
                        ps.setString(2, updatedAt);
                        ps.setString(3, entry.getKey());
                        updated += ps.executeUpdate();
                    }
                }
                conn.commit();
                conn.setAutoCommit(true);
                return updated;
            } catch (Exception ex) {
                try { conn.rollback(); } catch (SQLException ignored) {}
                try { conn.setAutoCommit(true); } catch (SQLException ignored) {}
                throw ex;
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Batch state update failed: " + ex.getMessage(), ex);
        }
    }

    public long createScrapeRun(String portal, int sinceDays, boolean dryRun) {
        String startedAt = Instant.now().toString();
        try (Connection conn = ds.getConnection()) {
            conn.setAutoCommit(false);
            try {
                try (PreparedStatement ps = conn.prepareStatement(
                        "INSERT INTO scrape_runs (portal, since_days, dry_run, status, started_at) VALUES (?, ?, ?, 'running', ?)")) {
                    ps.setString(1, portal);
                    ps.setInt(2, sinceDays);
                    ps.setInt(3, dryRun ? 1 : 0);
                    ps.setString(4, startedAt);
                    ps.executeUpdate();
                }
                long id = lastInsertRowId(conn);
                conn.commit();
                conn.setAutoCommit(true);
                return id;
            } catch (Exception ex) {
                try { conn.rollback(); } catch (SQLException ignored) {}
                try { conn.setAutoCommit(true); } catch (SQLException ignored) {}
                throw ex;
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Create scrape run failed: " + ex.getMessage(), ex);
        }
    }

    public ScrapeRunReceipt finishScrapeRun(
            long runId,
            String status,
            int fetchedCount,
            int addedCount,
            int duplicateCount,
            String errorMessage
    ) {
        String finishedAt = Instant.now().toString();
        try (Connection conn = ds.getConnection()) {
            try (PreparedStatement ps = conn.prepareStatement("""
                    UPDATE scrape_runs
                    SET status = ?, fetched_count = ?, added_count = ?, duplicate_count = ?, error_message = ?, finished_at = ?
                    WHERE id = ?
                    """)) {
                ps.setString(1, status);
                ps.setInt(2, fetchedCount);
                ps.setInt(3, addedCount);
                ps.setInt(4, duplicateCount);
                ps.setString(5, nonNull(errorMessage));
                ps.setString(6, finishedAt);
                ps.setLong(7, runId);
                ps.executeUpdate();
            }
            try (PreparedStatement ps = conn.prepareStatement("SELECT * FROM scrape_runs WHERE id = ?")) {
                ps.setLong(1, runId);
                try (ResultSet rs = ps.executeQuery()) {
                    if (!rs.next()) throw new IllegalStateException("Scrape run missing: " + runId);
                    return new ScrapeRunReceipt(
                            rs.getLong("id"),
                            rs.getString("portal"),
                            rs.getInt("since_days"),
                            rs.getInt("dry_run") == 1,
                            rs.getString("status"),
                            rs.getInt("fetched_count"),
                            rs.getInt("added_count"),
                            rs.getInt("duplicate_count"),
                            nonNull(rs.getString("error_message")),
                            rs.getString("started_at"),
                            rs.getString("finished_at")
                    );
                }
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Finish scrape run failed: " + ex.getMessage(), ex);
        }
    }

    public int[] applyScrapeItems(List<Map<String, Object>> items, boolean dryRun, String todayIso) {
        int addedCount = 0;
        int duplicateCount = 0;
        for (Map<String, Object> raw : items) {
            SeekJobMetadata meta = SeekApiMapper.fromMap(raw, "");
            if (meta.seekId().isEmpty() || meta.title().isEmpty()) continue;
            String canonicalUrl = "https://www.seek.com.au/job/" + meta.seekId();
            String dupId = findDuplicateJobId(canonicalUrl, "SEEK", meta.seekId());
            if (dupId != null) {
                duplicateCount++;
                continue;
            }
            if (!dryRun) {
                String posted = meta.postedDate().isEmpty() ? todayIso : meta.postedDate();
                String wt = meta.workType().isEmpty() ? "Full time" : meta.workType();
                insertJob(
                        new AddJobParams(
                                canonicalUrl,
                                canonicalUrl,
                                "SEEK",
                                "SEEK",
                                meta.seekId(),
                                meta.company().isEmpty() ? "Unknown" : meta.company(),
                                meta.role(),
                                meta.location().isEmpty() ? "Sydney NSW" : meta.location(),
                                wt,
                                posted,
                                "",
                                "source: SEEK; " + wt + (posted.isEmpty() ? "" : "; posted: " + posted),
                                new JdIntel(
                                        meta.salaryLabel(),
                                        meta.teaser(),
                                        meta.bulletPoints(),
                                        List.of(),
                                        meta.classification(),
                                        meta.subclassification(),
                                        meta.workArrangement(),
                                        meta.location(),
                                        null,
                                        null,
                                        null,
                                        "",
                                        false,
                                        null,
                                        "seek-v5-api"
                                )
                        ),
                        todayIso
                );
            }
            addedCount++;
        }
        return new int[]{items.size(), addedCount, duplicateCount};
    }

    public long createApplication(
            String jobId,
            String appliedDate,
            String company,
            String role,
            String scoreLabel,
            String status,
            String via,
            String url,
            String notes
    ) {
        String nowIso = Instant.now().toString();
        String effStatus = (status == null || status.isBlank()) ? "Applied" : status;
        try (Connection conn = ds.getConnection()) {
            conn.setAutoCommit(false);
            try {
                String resolvedJobId = null;
                if (jobId != null && !jobId.isBlank()) {
                    try (PreparedStatement ps = conn.prepareStatement("SELECT id FROM jobs WHERE id = ?")) {
                        ps.setString(1, jobId.trim());
                        try (ResultSet rs = ps.executeQuery()) {
                            if (rs.next()) resolvedJobId = rs.getString(1);
                        }
                    }
                }

                try (PreparedStatement ps = conn.prepareStatement("""
                        INSERT INTO applications (
                          job_id, applied_date, company, role, score_label, status,
                          via, url, notes, pdf_status, report_ref, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '❌', '-', ?, ?)
                        """)) {
                    if (resolvedJobId == null) ps.setNull(1, Types.VARCHAR);
                    else ps.setString(1, resolvedJobId);
                    ps.setString(2, appliedDate);
                    ps.setString(3, company);
                    ps.setString(4, role);
                    ps.setString(5, nonNull(scoreLabel));
                    ps.setString(6, effStatus);
                    ps.setString(7, via);
                    ps.setString(8, nonNull(url));
                    ps.setString(9, nonNull(notes));
                    ps.setString(10, nowIso);
                    ps.setString(11, nowIso);
                    ps.executeUpdate();
                }

                long appId = lastInsertRowId(conn);

                try (PreparedStatement ps = conn.prepareStatement("""
                        INSERT INTO status_events (application_id, event_date, from_status, to_status, source, note, created_at)
                        VALUES (?, ?, '', ?, 'workbench', 'Logged via workbench API', ?)
                        """)) {
                    ps.setLong(1, appId);
                    ps.setString(2, appliedDate);
                    ps.setString(3, effStatus);
                    ps.setString(4, nowIso);
                    ps.executeUpdate();
                }

                if (resolvedJobId != null) {
                    try (PreparedStatement ps = conn.prepareStatement("UPDATE jobs SET pipeline_stage = 'Processed', updated_at = ? WHERE id = ?")) {
                        ps.setString(1, nowIso);
                        ps.setString(2, resolvedJobId);
                        ps.executeUpdate();
                    }
                }

                conn.commit();
                conn.setAutoCommit(true);
                return appId;
            } catch (Exception ex) {
                try { conn.rollback(); } catch (SQLException ignored) {}
                try { conn.setAutoCommit(true); } catch (SQLException ignored) {}
                throw ex;
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Create application failed: " + ex.getMessage(), ex);
        }
    }

    public boolean applicationExists(long appId) {
        try (Connection conn = ds.getConnection();
             PreparedStatement ps = conn.prepareStatement("SELECT id FROM applications WHERE id = ?")) {
            ps.setLong(1, appId);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next();
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Application lookup failed: " + ex.getMessage(), ex);
        }
    }

    public int countEvidenceForApp(long appId) {
        try (Connection conn = ds.getConnection();
             PreparedStatement ps = conn.prepareStatement("SELECT COUNT(*) FROM evidence_files WHERE application_id = ?")) {
            ps.setLong(1, appId);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? rs.getInt(1) : 0;
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Count evidence failed: " + ex.getMessage(), ex);
        }
    }

    public boolean evidenceFilenameExists(long appId, String filename) {
        try (Connection conn = ds.getConnection();
             PreparedStatement ps = conn.prepareStatement("SELECT id FROM evidence_files WHERE application_id = ? AND filename = ?")) {
            ps.setLong(1, appId);
            ps.setString(2, filename);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next();
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Evidence filename lookup failed: " + ex.getMessage(), ex);
        }
    }

    public EvidenceFile insertEvidenceFile(
            long applicationId,
            String filename,
            String storageRelPath,
            String mimeType,
            long sizeBytes,
            String sha256
    ) {
        String createdAt = Instant.now().toString();
        try (Connection conn = ds.getConnection()) {
            conn.setAutoCommit(false);
            try {
                try (PreparedStatement ps = conn.prepareStatement("""
                        INSERT INTO evidence_files (application_id, filename, storage_rel_path, mime_type, size_bytes, sha256, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                        """)) {
                    ps.setLong(1, applicationId);
                    ps.setString(2, filename);
                    ps.setString(3, storageRelPath);
                    ps.setString(4, mimeType);
                    ps.setLong(5, sizeBytes);
                    ps.setString(6, sha256);
                    ps.setString(7, createdAt);
                    ps.executeUpdate();
                }
                long id = lastInsertRowId(conn);
                conn.commit();
                conn.setAutoCommit(true);
                return new EvidenceFile(
                        id,
                        applicationId,
                        filename,
                        storageRelPath,
                        mimeType,
                        sizeBytes,
                        sha256,
                        "/api/applications/" + applicationId + "/evidence/" + encodeUriComponent(filename),
                        createdAt
                );
            } catch (Exception ex) {
                try { conn.rollback(); } catch (SQLException ignored) {}
                try { conn.setAutoCommit(true); } catch (SQLException ignored) {}
                throw ex;
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Insert evidence failed: " + ex.getMessage(), ex);
        }
    }

    public ApplicationRecord getApplicationRecord(long appId) {
        try (Connection conn = ds.getConnection()) {
            List<EvidenceFile> evidence = new ArrayList<>();
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT * FROM evidence_files WHERE application_id = ? ORDER BY filename ASC, id ASC")) {
                ps.setLong(1, appId);
                try (ResultSet ers = ps.executeQuery()) {
                    while (ers.next()) {
                        String fn = ers.getString("filename");
                        evidence.add(new EvidenceFile(
                                ers.getLong("id"),
                                ers.getLong("application_id"),
                                fn,
                                ers.getString("storage_rel_path"),
                                ers.getString("mime_type"),
                                ers.getLong("size_bytes"),
                                ers.getString("sha256"),
                                "/api/applications/" + appId + "/evidence/" + encodeUriComponent(fn),
                                ers.getString("created_at")
                        ));
                    }
                }
            }
            try (PreparedStatement ps = conn.prepareStatement("SELECT * FROM applications WHERE id = ?")) {
                ps.setLong(1, appId);
                try (ResultSet rs = ps.executeQuery()) {
                    if (!rs.next()) return null;
                    return new ApplicationRecord(
                            rs.getLong("id"),
                            rs.getString("job_id"),
                            rs.getString("applied_date"),
                            rs.getString("company"),
                            rs.getString("role"),
                            nonNull(rs.getString("score_label")),
                            nonNull(rs.getString("status")),
                            nonNull(rs.getString("via")),
                            nonNull(rs.getString("url")),
                            nonNull(rs.getString("notes")),
                            nonNull(rs.getString("pdf_status")),
                            nonNull(rs.getString("report_ref")),
                            evidence,
                            rs.getString("created_at"),
                            rs.getString("updated_at")
                    );
                }
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Load application failed: " + ex.getMessage(), ex);
        }
    }

    public EffortReport buildEffortReport(String from, String to, String generatedOn) {
        Map<Integer, List<String>> evMap = new HashMap<>();
        List<EffortRow> rows = new ArrayList<>();
        int withEvidence = 0;
        int missingEvidence = 0;

        try (Connection conn = ds.getConnection()) {
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT application_id, filename FROM evidence_files ORDER BY filename ASC, id ASC");
                 ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    evMap.computeIfAbsent(rs.getInt("application_id"), _ -> new ArrayList<>())
                            .add(rs.getString("filename"));
                }
            }

            try (PreparedStatement ps = conn.prepareStatement("""
                    SELECT a.*,
                           (SELECT se.event_date FROM status_events se WHERE se.application_id = a.id ORDER BY se.event_date ASC, se.id ASC LIMIT 1) AS first_event_date
                    FROM applications a
                    ORDER BY a.id ASC
                    """);
                 ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String firstEv = rs.getString("first_event_date");
                    boolean hasEv = firstEv != null && firstEv.length() == 10;
                    String effDate = hasEv ? firstEv : nonNull(rs.getString("applied_date"));
                    if (effDate.compareTo(from) < 0 || effDate.compareTo(to) > 0) continue;

                    int appId = rs.getInt("id");
                    List<String> files = evMap.getOrDefault(appId, List.of());
                    if (!files.isEmpty()) withEvidence++;
                    else missingEvidence++;

                    String notes = nonNull(rs.getString("notes"));
                    String reportRef = nonNull(rs.getString("report_ref"));
                    rows.add(new EffortRow(
                            appId,
                            effDate,
                            hasEv ? "status-log" : "tracker",
                            nonNull(rs.getString("company")),
                            nonNull(rs.getString("role")),
                            nonNull(rs.getString("status")),
                            nonNull(rs.getString("via")),
                            extractRef(notes, reportRef),
                            nonNull(rs.getString("url")),
                            List.copyOf(files)
                    ));
                }
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Build effort report failed: " + ex.getMessage(), ex);
        }

        return new EffortReport(from, to, generatedOn, rows.size(), withEvidence, missingEvidence, rows);
    }

    public List<MarkdownCsvExporter.TrackerRowView> getTrackerRowsForExport() {
        List<MarkdownCsvExporter.TrackerRowView> rows = new ArrayList<>();
        try (Connection conn = ds.getConnection();
             PreparedStatement ps = conn.prepareStatement("SELECT * FROM applications ORDER BY id ASC");
             ResultSet rs = ps.executeQuery()) {
            while (rs.next()) {
                rows.add(new MarkdownCsvExporter.TrackerRowView(
                        rs.getInt("id"),
                        nonNull(rs.getString("applied_date")),
                        nonNull(rs.getString("company")),
                        nonNull(rs.getString("role")),
                        nonNull(rs.getString("score_label")),
                        nonNull(rs.getString("status")),
                        nonNull(rs.getString("pdf_status")),
                        nonNull(rs.getString("report_ref")),
                        nonNull(rs.getString("notes")),
                        nonNull(rs.getString("url"))
                ));
            }
            return rows;
        } catch (SQLException ex) {
            throw new IllegalStateException("Export tracker failed: " + ex.getMessage(), ex);
        }
    }

    private static long lastInsertRowId(Connection conn) throws SQLException {
        try (PreparedStatement ps = conn.prepareStatement("SELECT last_insert_rowid()");
             ResultSet rs = ps.executeQuery()) {
            return rs.next() ? rs.getLong(1) : 0L;
        }
    }

    private RawJobRow mapRawJobRow(ResultSet rs) throws SQLException {
        String intelSource = rs.getString("intel_source");
        JdIntel intel = null;
        if (intelSource != null) {
            List<String> bullets = parseBullets(rs.getString("bullet_points_json"));
            Double fitOvr = rs.getObject("fit_score_ovr") == null ? null : rs.getDouble("fit_score_ovr");
            Double ofertaScore = rs.getObject("oferta_score") == null ? null : rs.getDouble("oferta_score");
            Object lrObj = rs.getObject("licence_risk_ovr");
            Boolean licenceOvr = lrObj == null ? null : (((Number) lrObj).intValue() == 1);
            intel = new JdIntel(
                    nonNull(rs.getString("salary_label")),
                    nonNull(rs.getString("teaser")),
                    bullets,
                    List.of(),
                    nonNull(rs.getString("classification")),
                    nonNull(rs.getString("subclassification")),
                    nonNull(rs.getString("work_arrangement")),
                    nonNull(rs.getString("location_label")),
                    rs.getString("resolved_loc_ovr"),
                    fitOvr,
                    ofertaScore,
                    nonNull(rs.getString("jd_summary")),
                    rs.getInt("closed") == 1,
                    licenceOvr,
                    intelSource
            );
        }
        return new RawJobRow(
                rs.getString("id"),
                rs.getString("portal"),
                rs.getString("external_id"),
                rs.getString("canonical_url"),
                rs.getString("company"),
                rs.getString("role"),
                nonNull(rs.getString("location_raw")),
                nonNull(rs.getString("work_type")),
                nonNull(rs.getString("posted_date")),
                nonNull(rs.getString("closes_date")),
                nonNull(rs.getString("raw_meta")),
                nonNull(rs.getString("triage_status")),
                intel
        );
    }

    private List<String> parseBullets(String raw) {
        if (raw == null || raw.isBlank()) return List.of();
        try {
            return json.readValue(raw, LIST_STRING_TYPE);
        } catch (Exception ignored) {
            return List.of();
        }
    }

    public WorkbenchProfile.ProfileOverrides getProfileOverrides() {
        try (Connection conn = ds.getConnection();
             PreparedStatement ps = conn.prepareStatement("""
                     SELECT candidate_name, candidate_contact, home_label, metro_label, report_heading, report_footer, updated_at
                     FROM profile_settings WHERE id = 1
                     """);
             ResultSet rs = ps.executeQuery()) {
            if (rs.next()) {
                return new WorkbenchProfile.ProfileOverrides(
                        rs.getString("candidate_name"),
                        rs.getString("candidate_contact"),
                        rs.getString("home_label"),
                        rs.getString("metro_label"),
                        rs.getString("report_heading"),
                        rs.getString("report_footer"),
                        rs.getString("updated_at")
                );
            }
            return WorkbenchProfile.ProfileOverrides.EMPTY;
        } catch (SQLException ex) {
            throw new IllegalStateException("Failed to read profile_settings: " + ex.getMessage(), ex);
        }
    }

    public WorkbenchProfile.ProfileOverrides upsertProfileOverrides(
            String candidateName,
            String candidateContact,
            String homeLabel,
            String metroLabel,
            String reportHeading,
            String reportFooter
    ) {
        String now = Instant.now().toString();
        try (Connection conn = ds.getConnection();
             PreparedStatement ps = conn.prepareStatement("""
                     INSERT INTO profile_settings (id, candidate_name, candidate_contact, home_label, metro_label, report_heading, report_footer, updated_at)
                     VALUES (1, ?, ?, ?, ?, ?, ?, ?)
                     ON CONFLICT(id) DO UPDATE SET
                         candidate_name = excluded.candidate_name,
                         candidate_contact = excluded.candidate_contact,
                         home_label = excluded.home_label,
                         metro_label = excluded.metro_label,
                         report_heading = excluded.report_heading,
                         report_footer = excluded.report_footer,
                         updated_at = excluded.updated_at
                     """)) {
            setNullableString(ps, 1, candidateName);
            setNullableString(ps, 2, candidateContact);
            setNullableString(ps, 3, homeLabel);
            setNullableString(ps, 4, metroLabel);
            setNullableString(ps, 5, reportHeading);
            setNullableString(ps, 6, reportFooter);
            ps.setString(7, now);
            ps.executeUpdate();
            return new WorkbenchProfile.ProfileOverrides(
                    candidateName, candidateContact, homeLabel, metroLabel, reportHeading, reportFooter, now
            );
        } catch (SQLException ex) {
            throw new IllegalStateException("Failed to save profile_settings: " + ex.getMessage(), ex);
        }
    }

    private static void setNullableString(PreparedStatement ps, int idx, String val) throws SQLException {
        if (val == null) ps.setNull(idx, Types.VARCHAR);
        else ps.setString(idx, val);
    }

    private static String extractRef(String notes, String reportRef) {
        Matcher m = REF_PATTERN.matcher(notes);
        if (m.find()) return m.group(1);
        return reportRef.trim();
    }

    private static String nonNull(String s) {
        return s == null ? "" : s;
    }

    public static String encodeUriComponent(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private record RawJobRow(
            String id,
            String portal,
            String externalId,
            String canonicalUrl,
            String company,
            String role,
            String locationRaw,
            String workType,
            String postedDate,
            String closesDate,
            String rawMeta,
            String triageStatus,
            JdIntel intel
    ) {}
}
