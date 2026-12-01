package dev.khong.workbench.springboot.repo;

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
import dev.khong.workbench.springboot.WorkbenchProperties;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ApplicationRecord;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.EvidenceFile;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ScrapeRunReceipt;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Repository
public class WorkbenchRepository {

    private static final Pattern REF_PATTERN = Pattern.compile("\\bRef:\\s*([A-Za-z0-9._-]+)", Pattern.CASE_INSENSITIVE);
    private static final TypeReference<List<String>> LIST_STRING_TYPE = new TypeReference<>() {};

    private static final Comparator<CatalogJob> CATALOG_COMPARATOR = (a, b) -> {
        int c = Double.compare(b.rating(), a.rating());
        if (c != 0) return c;
        c = Double.compare(b.fitScore(), a.fitScore());
        if (c != 0) return c;
        c = Double.compare(b.locScore(), a.locScore());
        if (c != 0) return c;
        if (a.urgent() != b.urgent()) return a.urgent() ? -1 : 1;
        String ac = a.closes().isEmpty() ? "9999-12-31" : a.closes();
        String bc = b.closes().isEmpty() ? "9999-12-31" : b.closes();
        c = ac.compareTo(bc);
        if (c != 0) return c;
        return b.posted().compareTo(a.posted());
    };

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

    private final JdbcClient jdbc;
    private final TransactionTemplate tx;
    private final ObjectMapper json;
    private final WorkbenchProperties props;

    public WorkbenchRepository(JdbcClient jdbc, TransactionTemplate tx, ObjectMapper json, WorkbenchProperties props) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.json = json;
        this.props = props;
    }

    public void ping() {
        jdbc.sql("SELECT 1").query(Integer.class).single();
    }

    public ActiveCatalogData loadActiveCatalog(String todayIso) {
        List<RawJobRow> jobRows = jdbc.sql("""
                SELECT j.*,
                       i.salary_label, i.teaser, i.bullet_points_json, i.classification,
                       i.subclassification, i.work_arrangement, i.location_label,
                       i.resolved_loc_ovr, i.fit_score_ovr, i.oferta_score,
                       i.jd_summary, i.closed, i.licence_risk_ovr, i.source AS intel_source
                FROM jobs j
                LEFT JOIN job_intel i ON i.job_id = j.id
                WHERE COALESCE(i.closed, 0) = 0
                """)
                .query(this::mapRawJobRow)
                .list();

        Map<String, List<JobLink>> linksByJob = new HashMap<>();
        jdbc.sql("SELECT job_id, label, portal, url FROM job_links ORDER BY id ASC")
                .query(rs -> {
                    String jobId = rs.getString("job_id");
                    linksByJob.computeIfAbsent(jobId, _ -> new ArrayList<>())
                            .add(new JobLink(rs.getString("label"), rs.getString("portal"), rs.getString("url")));
                });

        Map<String, TrackerMatch> appByJobId = new HashMap<>();
        Map<String, TrackerMatch> appByUrl = new HashMap<>();
        Map<String, TrackerMatch> appBySeek = new HashMap<>();
        Map<String, TrackerMatch> appByWfa = new HashMap<>();
        Map<String, TrackerMatch> appByCr = new HashMap<>();
        String monthPrefix = todayIso.substring(0, 7);
        int[] monthApplied = {0};

        jdbc.sql("SELECT id, job_id, company, role, score_label, status, url, applied_date FROM applications ORDER BY id DESC")
                .query(rs -> {
                    String appliedDate = nonNull(rs.getString("applied_date"));
                    if (appliedDate.startsWith(monthPrefix)) {
                        monthApplied[0]++;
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
                });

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
            ScoredJob scored = TriageEngine.classifyAndScore(input, todayIso, jr.intel(), props.workbenchProfile());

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
                monthApplied[0]
        );
    }

    public CatalogJob getJobRecordById(String jobId, String todayIso) {
        List<RawJobRow> rows = jdbc.sql("""
                SELECT j.*,
                       i.salary_label, i.teaser, i.bullet_points_json, i.classification,
                       i.subclassification, i.work_arrangement, i.location_label,
                       i.resolved_loc_ovr, i.fit_score_ovr, i.oferta_score,
                       i.jd_summary, i.closed, i.licence_risk_ovr, i.source AS intel_source
                FROM jobs j
                LEFT JOIN job_intel i ON i.job_id = j.id
                WHERE j.id = ?
                """)
                .param(jobId)
                .query(this::mapRawJobRow)
                .list();
        if (rows.isEmpty()) return null;
        RawJobRow jr = rows.getFirst();

        List<JobLink> links = jdbc.sql("SELECT label, portal, url FROM job_links WHERE job_id = ? ORDER BY id ASC")
                .param(jobId)
                .query((rs, _) -> new JobLink(rs.getString("label"), rs.getString("portal"), rs.getString("url")))
                .list();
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
        ScoredJob scored = TriageEngine.classifyAndScore(input, todayIso, jr.intel(), props.workbenchProfile());

        List<TrackerMatch> apps = jdbc.sql("SELECT id, company, role, score_label, status, url FROM applications WHERE job_id = ? ORDER BY id DESC LIMIT 1")
                .param(jobId)
                .query((rs, _) -> new TrackerMatch(
                        rs.getInt("id"),
                        nonNull(rs.getString("company")),
                        nonNull(rs.getString("role")),
                        nonNull(rs.getString("score_label")),
                        nonNull(rs.getString("status")),
                        nonNull(rs.getString("url"))
                ))
                .list();
        TrackerMatch tr = apps.isEmpty() ? null : apps.getFirst();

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
        List<String> byUrl = jdbc.sql("SELECT id FROM jobs WHERE canonical_url = ? LIMIT 1")
                .param(canonicalUrl)
                .query(String.class)
                .list();
        if (!byUrl.isEmpty()) return byUrl.getFirst();

        if (externalId != null && !externalId.isEmpty()) {
            List<String> byExt = jdbc.sql("SELECT id FROM jobs WHERE portal = ? AND external_id = ? LIMIT 1")
                    .params(portal, externalId)
                    .query(String.class)
                    .list();
            if (!byExt.isEmpty()) return byExt.getFirst();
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

        String jobId = tx.execute(_ -> {
            List<String> existing = jdbc.sql("SELECT id FROM jobs WHERE id = ?").param(baseId).query(String.class).list();
            String id = existing.isEmpty() ? baseId : baseId + "-" + Long.toString(System.currentTimeMillis(), 36);
            String loc = (p.location() == null || p.location().isBlank()) ? "Sydney NSW" : p.location().trim();
            String wt = (p.workType() == null || p.workType().isBlank()) ? "Not specified" : p.workType().trim();
            String rawMeta = (p.rawMeta() != null && !p.rawMeta().isBlank())
                    ? p.rawMeta().trim()
                    : "source: " + p.linkLabel() + "; " + wt + (p.postedDate() != null && !p.postedDate().isEmpty() ? "; posted: " + p.postedDate() : "");

            jdbc.sql("""
                    INSERT INTO jobs (
                      id, portal, external_id, canonical_url, company, role,
                      location_raw, work_type, posted_date, closes_date, raw_meta,
                      triage_status, pipeline_stage, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Todo', 'Pending', ?, ?)
                    """)
                    .params(
                            id,
                            p.portal(),
                            p.externalId(),
                            p.canonicalUrl(),
                            p.company(),
                            p.role(),
                            loc,
                            wt,
                            nonNull(p.postedDate()),
                            nonNull(p.closesDate()),
                            rawMeta,
                            nowIso,
                            nowIso
                    )
                    .update();

            jdbc.sql("INSERT INTO job_links (job_id, portal, label, url, created_at) VALUES (?, ?, ?, ?, ?)")
                    .params(id, p.portal(), (p.linkLabel() == null || p.linkLabel().isBlank()) ? p.portal() : p.linkLabel(), p.canonicalUrl(), nowIso)
                    .update();

            if (p.intel() != null) {
                upsertIntelRow(id, p.intel(), nowIso);
            }
            return id;
        });

        return getJobRecordById(jobId, todayIso);
    }

    public CatalogJob upsertIntel(String jobId, JdIntel intel, String todayIso) {
        List<String> exists = jdbc.sql("SELECT id FROM jobs WHERE id = ?").param(jobId).query(String.class).list();
        if (exists.isEmpty()) return null;
        String nowIso = Instant.now().toString();
        tx.executeWithoutResult(_ -> upsertIntelRow(jobId, intel, nowIso));
        return getJobRecordById(jobId, todayIso);
    }

    private void upsertIntelRow(String jobId, JdIntel intel, String nowIso) {
        String bulletsJson;
        try {
            bulletsJson = json.writeValueAsString(intel.safeBulletPoints());
        } catch (Exception ex) {
            bulletsJson = "[]";
        }
        Integer licenceInt = intel.licenceRisk() == null ? null : (intel.licenceRisk() ? 1 : 0);
        jdbc.sql("""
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
                """)
                .params(
                        jobId,
                        nonNull(intel.salaryLabel()),
                        nonNull(intel.teaser()),
                        bulletsJson,
                        nonNull(intel.classification()),
                        nonNull(intel.subclassification()),
                        nonNull(intel.workArrangement()),
                        nonNull(intel.locationLabel()),
                        intel.resolvedLocation(),
                        intel.fitScore(),
                        intel.ofertaScore(),
                        nonNull(intel.jdSummary()),
                        intel.closed() ? 1 : 0,
                        licenceInt,
                        (intel.source() == null || intel.source().isBlank()) ? "workbench" : intel.source(),
                        nowIso
                )
                .update();
    }

    public String updateTriage(String jobId, String status) {
        String updatedAt = Instant.now().toString();
        int changed = jdbc.sql("UPDATE jobs SET triage_status = ?, updated_at = ? WHERE id = ?")
                .params(status, updatedAt, jobId)
                .update();
        return changed == 0 ? null : updatedAt;
    }

    public Map<String, String> getNonTodoStates() {
        Map<String, String> out = new LinkedHashMap<>();
        jdbc.sql("SELECT id, triage_status FROM jobs WHERE triage_status != 'Todo'")
                .query(rs -> {
                    out.put(rs.getString("id"), rs.getString("triage_status"));
                });
        return out;
    }

    public int updateStatesBatch(Map<String, String> statuses) {
        String updatedAt = Instant.now().toString();
        Integer count = tx.execute(_ -> {
            int updated = 0;
            for (Map.Entry<String, String> entry : statuses.entrySet()) {
                updated += jdbc.sql("UPDATE jobs SET triage_status = ?, updated_at = ? WHERE id = ?")
                        .params(entry.getValue(), updatedAt, entry.getKey())
                        .update();
            }
            return updated;
        });
        return count == null ? 0 : count;
    }

    public long createScrapeRun(String portal, int sinceDays, boolean dryRun) {
        String startedAt = Instant.now().toString();
        Long id = tx.execute(_ -> {
            jdbc.sql("INSERT INTO scrape_runs (portal, since_days, dry_run, status, started_at) VALUES (?, ?, ?, 'running', ?)")
                    .params(portal, sinceDays, dryRun ? 1 : 0, startedAt)
                    .update();
            return jdbc.sql("SELECT last_insert_rowid()").query(Long.class).single();
        });
        return id == null ? 0L : id;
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
        jdbc.sql("""
                UPDATE scrape_runs
                SET status = ?, fetched_count = ?, added_count = ?, duplicate_count = ?, error_message = ?, finished_at = ?
                WHERE id = ?
                """)
                .params(status, fetchedCount, addedCount, duplicateCount, nonNull(errorMessage), finishedAt, runId)
                .update();

        return jdbc.sql("SELECT * FROM scrape_runs WHERE id = ?")
                .param(runId)
                .query((rs, _) -> new ScrapeRunReceipt(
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
                ))
                .single();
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
        Long createdId = tx.execute(_ -> {
            String resolvedJobId = null;
            if (jobId != null && !jobId.isBlank()) {
                List<String> match = jdbc.sql("SELECT id FROM jobs WHERE id = ?").param(jobId.trim()).query(String.class).list();
                if (!match.isEmpty()) resolvedJobId = match.getFirst();
            }

            jdbc.sql("""
                    INSERT INTO applications (
                      job_id, applied_date, company, role, score_label, status,
                      via, url, notes, pdf_status, report_ref, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '❌', '-', ?, ?)
                    """)
                    .params(
                            resolvedJobId,
                            appliedDate,
                            company,
                            role,
                            nonNull(scoreLabel),
                            (status == null || status.isBlank()) ? "Applied" : status,
                            via,
                            nonNull(url),
                            nonNull(notes),
                            nowIso,
                            nowIso
                    )
                    .update();
            long appId = jdbc.sql("SELECT last_insert_rowid()").query(Long.class).single();

            jdbc.sql("""
                    INSERT INTO status_events (application_id, event_date, from_status, to_status, source, note, created_at)
                    VALUES (?, ?, '', ?, 'workbench', 'Logged via workbench API', ?)
                    """)
                    .params(appId, appliedDate, (status == null || status.isBlank()) ? "Applied" : status, nowIso)
                    .update();

            if (resolvedJobId != null) {
                jdbc.sql("UPDATE jobs SET pipeline_stage = 'Processed', updated_at = ? WHERE id = ?")
                        .params(nowIso, resolvedJobId)
                        .update();
            }
            return appId;
        });
        return createdId == null ? 0L : createdId;
    }

    public boolean applicationExists(long appId) {
        return !jdbc.sql("SELECT id FROM applications WHERE id = ?").param(appId).query(Long.class).list().isEmpty();
    }

    public int countEvidenceForApp(long appId) {
        Integer cnt = jdbc.sql("SELECT COUNT(*) FROM evidence_files WHERE application_id = ?")
                .param(appId)
                .query(Integer.class)
                .single();
        return cnt == null ? 0 : cnt;
    }

    public boolean evidenceFilenameExists(long appId, String filename) {
        return !jdbc.sql("SELECT id FROM evidence_files WHERE application_id = ? AND filename = ?")
                .params(appId, filename)
                .query(Long.class)
                .list()
                .isEmpty();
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
        Long id = tx.execute(_ -> {
            jdbc.sql("""
                    INSERT INTO evidence_files (application_id, filename, storage_rel_path, mime_type, size_bytes, sha256, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """)
                    .params(applicationId, filename, storageRelPath, mimeType, sizeBytes, sha256, createdAt)
                    .update();
            return jdbc.sql("SELECT last_insert_rowid()").query(Long.class).single();
        });
        return new EvidenceFile(
                id == null ? 0L : id,
                applicationId,
                filename,
                storageRelPath,
                mimeType,
                sizeBytes,
                sha256,
                "/api/applications/" + applicationId + "/evidence/" + encodeUriComponent(filename),
                createdAt
        );
    }

    public ApplicationRecord getApplicationRecord(long appId) {
        List<EvidenceFile> evidence = jdbc.sql("SELECT * FROM evidence_files WHERE application_id = ? ORDER BY filename ASC, id ASC")
                .param(appId)
                .query((ers, _) -> new EvidenceFile(
                        ers.getLong("id"),
                        ers.getLong("application_id"),
                        ers.getString("filename"),
                        ers.getString("storage_rel_path"),
                        ers.getString("mime_type"),
                        ers.getLong("size_bytes"),
                        ers.getString("sha256"),
                        "/api/applications/" + appId + "/evidence/" + encodeUriComponent(ers.getString("filename")),
                        ers.getString("created_at")
                ))
                .list();
        List<ApplicationRecord> list = jdbc.sql("SELECT * FROM applications WHERE id = ?")
                .param(appId)
                .query((rs, _) -> new ApplicationRecord(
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
                ))
                .list();
        return list.isEmpty() ? null : list.getFirst();
    }

    public EffortReport buildEffortReport(String from, String to, String generatedOn) {
        Map<Integer, List<String>> evMap = new HashMap<>();
        jdbc.sql("SELECT application_id, filename FROM evidence_files ORDER BY filename ASC, id ASC")
                .query(rs -> {
                    evMap.computeIfAbsent(rs.getInt("application_id"), _ -> new ArrayList<>())
                            .add(rs.getString("filename"));
                });

        List<EffortRow> rows = new ArrayList<>();
        int[] counters = {0, 0}; // withEvidence, missingEvidence
        jdbc.sql("""
                SELECT a.*,
                       (SELECT se.event_date FROM status_events se WHERE se.application_id = a.id ORDER BY se.event_date ASC, se.id ASC LIMIT 1) AS first_event_date
                FROM applications a
                ORDER BY a.id ASC
                """)
                .query(rs -> {
                    String firstEv = rs.getString("first_event_date");
                    boolean hasEv = firstEv != null && firstEv.length() == 10;
                    String effDate = hasEv ? firstEv : nonNull(rs.getString("applied_date"));
                    if (effDate.compareTo(from) < 0 || effDate.compareTo(to) > 0) return;

                    int appId = rs.getInt("id");
                    List<String> files = evMap.getOrDefault(appId, List.of());
                    if (!files.isEmpty()) counters[0]++;
                    else counters[1]++;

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
                });

        return new EffortReport(from, to, generatedOn, rows.size(), counters[0], counters[1], rows);
    }

    public List<MarkdownCsvExporter.TrackerRowView> getTrackerRowsForExport() {
        return jdbc.sql("SELECT * FROM applications ORDER BY id ASC")
                .query((rs, _) -> new MarkdownCsvExporter.TrackerRowView(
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
                ))
                .list();
    }

    private RawJobRow mapRawJobRow(ResultSet rs, int rowNum) throws SQLException {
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
        List<WorkbenchProfile.ProfileOverrides> list = jdbc.sql("""
                SELECT candidate_name, candidate_contact, home_label, metro_label, report_heading, report_footer, updated_at
                FROM profile_settings
                WHERE id = 1
                """)
                .query((rs, _) -> new WorkbenchProfile.ProfileOverrides(
                        rs.getString("candidate_name"),
                        rs.getString("candidate_contact"),
                        rs.getString("home_label"),
                        rs.getString("metro_label"),
                        rs.getString("report_heading"),
                        rs.getString("report_footer"),
                        rs.getString("updated_at")
                ))
                .list();
        return list.isEmpty() ? WorkbenchProfile.ProfileOverrides.EMPTY : list.getFirst();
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
        jdbc.sql("""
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
                """)
                .param(candidateName)
                .param(candidateContact)
                .param(homeLabel)
                .param(metroLabel)
                .param(reportHeading)
                .param(reportFooter)
                .param(now)
                .update();
        return getProfileOverrides();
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
