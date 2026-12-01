package dev.khong.workbench.springboot.service;

import dev.khong.workbench.domain.CatalogJob;
import dev.khong.workbench.domain.EffortReport;
import dev.khong.workbench.domain.JdIntel;
import dev.khong.workbench.domain.JobInput;
import dev.khong.workbench.domain.NormalizedUrl;
import dev.khong.workbench.domain.ScoredJob;
import dev.khong.workbench.domain.TriageEngine;
import dev.khong.workbench.domain.TypstEffortBuilder;
import dev.khong.workbench.domain.UrlCanonicalizer;
import dev.khong.workbench.domain.WorkbenchProfile;
import dev.khong.workbench.springboot.ApiException;
import dev.khong.workbench.springboot.WorkbenchProperties;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.AddJobRequest;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ApplicationRecord;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.EffortEvidenceLink;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.EffortEvidenceSummary;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.EffortPdfResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.EffortReportResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.EffortRowDto;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.EvidenceFile;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.JobsCatalogResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ProfileCandidate;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ProfileLocationLabels;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ProfileOverridesDto;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ProfilePortalConfig;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ProfileQuickApply;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ProfileReportPreset;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ProfileResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ProfileSettingsUpdateRequest;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.QuickApplyTemplateDto;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ResumeFile;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ScoreJobInput;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ScoreJobsRequest;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ScoreJobsResponse;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ScrapeJobsRequest;
import dev.khong.workbench.springboot.dto.WorkbenchDtos.ScrapeRunReceipt;
import dev.khong.workbench.springboot.repo.WorkbenchRepository;
import dev.khong.workbench.springboot.repo.WorkbenchRepository.ActiveCatalogData;
import dev.khong.workbench.springboot.repo.WorkbenchRepository.AddJobParams;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.net.http.HttpTimeoutException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

@Service
public class WorkbenchService {

    public static final Set<String> ALLOWED_TRIAGE = Set.of("Todo", "Saved", "Skip");
    public static final Set<String> ALLOWED_EVIDENCE_EXTS = Set.of(".pdf", ".docx", ".rtf", ".jpg", ".jpeg", ".png", ".doc");
    public static final Map<String, String> MIME_BY_EXT = Map.of(
            ".pdf", "application/pdf",
            ".png", "image/png",
            ".jpg", "image/jpeg",
            ".jpeg", "image/jpeg",
            ".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            ".doc", "application/msword",
            ".rtf", "application/rtf"
    );

    private final WorkbenchRepository repo;
    private final SeekClientService seekClient;
    private final TypstService typst;
    private final WorkbenchProperties props;
    private final AtomicBoolean scrapeLock = new AtomicBoolean(false);
    private volatile WorkbenchProfile.ProfileOverrides cachedOverrides;

    public WorkbenchService(
            WorkbenchRepository repo,
            SeekClientService seekClient,
            TypstService typst,
            WorkbenchProperties props
    ) {
        this.repo = repo;
        this.seekClient = seekClient;
        this.typst = typst;
        this.props = props;
    }

    public JobsCatalogResponse listJobs(
            String sector,
            Boolean hills,
            Boolean metroCbd,
            Boolean fresh,
            Boolean urgent,
            String triage,
            String portal,
            String search,
            String sort,
            int offset,
            Integer limit
    ) {
        String todayIso = props.effectiveTodayIso(null);
        ActiveCatalogData cat = repo.loadActiveCatalog(todayIso);
        String searchLower = search == null ? "" : search.trim().toLowerCase(Locale.ROOT);
        String portalLower = portal == null ? "" : portal.trim().toLowerCase(Locale.ROOT);

        List<CatalogJob> filtered = cat.jobs().stream()
                .filter(j -> sector == null || sector.isEmpty() || sector.equals(j.sector()))
                .filter(j -> hills == null || j.hills() == hills)
                .filter(j -> metroCbd == null || j.metroCbd() == metroCbd)
                .filter(j -> fresh == null || j.fresh() == fresh)
                .filter(j -> urgent == null || j.urgent() == urgent)
                .filter(j -> triage == null || triage.isEmpty() || triage.equals(j.triageStatus()))
                .filter(j -> portalLower.isEmpty() || j.links().stream().anyMatch(l -> l.portal().toLowerCase(Locale.ROOT).equals(portalLower)))
                .filter(j -> searchLower.isEmpty() || (j.company() + " " + j.role() + " " + j.location() + " " + j.note()).toLowerCase(Locale.ROOT).contains(searchLower))
                .sorted(comparatorFor(sort))
                .toList();

        int safeOffset = Math.max(0, offset);
        int cap = limit == null ? filtered.size() : Math.min(5000, Math.max(1, limit));
        int toIdx = Math.min(filtered.size(), safeOffset + cap);
        List<CatalogJob> sliced = safeOffset >= filtered.size() ? List.of() : filtered.subList(safeOffset, toIdx);

        return new JobsCatalogResponse(
                Instant.now().toString(),
                cat.counts(),
                sliced,
                cat.monthApplied(),
                listResumeMeta()
        );
    }

    public ScoreJobsResponse scoreBatch(ScoreJobsRequest req) {
        if (req == null || req.jobs() == null) {
            throw new ApiException(400, "INVALID_SCORE_REQUEST", "Body must contain a jobs array");
        }
        String todayIso = props.effectiveTodayIso(req.todayIso());
        List<ScoredJob> scored = new ArrayList<>(req.jobs().size());
        for (ScoreJobInput item : req.jobs()) {
            if (item == null || isBlank(item.url()) || isBlank(item.company()) || isBlank(item.role())) {
                throw new ApiException(400, "INVALID_SCORE_REQUEST", "Each job item requires url, company, and role");
            }
            JobInput input = new JobInput(
                    item.url(),
                    item.url(),
                    isBlank(item.portal()) ? "Other" : item.portal(),
                    isBlank(item.portal()) ? "Portal" : item.portal(),
                    item.seekId(),
                    item.company(),
                    item.role(),
                    isBlank(item.location()) ? "Sydney NSW" : item.location(),
                    isBlank(item.workType()) ? "Not specified" : item.workType(),
                    isBlank(item.posted()) ? "" : item.posted(),
                    isBlank(item.closes()) ? "" : item.closes(),
                    isBlank(item.rawMeta()) ? "" : item.rawMeta(),
                    "Todo"
            );
            JdIntel intel = item.intel() == null ? null : item.intel().toDomain();
            scored.add(TriageEngine.classifyAndScore(input, todayIso, intel, props.workbenchProfile()));
        }
        return new ScoreJobsResponse(scored);
    }

    public NormalizedUrl validateAndNormalize(String rawUrl) {
        try {
            UrlCanonicalizer.validateHttpUrl(rawUrl);
        } catch (IllegalArgumentException ex) {
            throw new ApiException(400, "INVALID_URL", ex.getMessage());
        }
        return UrlCanonicalizer.normalizeSeekUrl(rawUrl);
    }

    public AddJobResult addJob(AddJobRequest req) {
        if (req == null || isBlank(req.url()) || isBlank(req.company()) || isBlank(req.role())) {
            throw new ApiException(400, "MISSING_FIELDS", "url, company, and role are required");
        }
        NormalizedUrl norm = validateAndNormalize(req.url());
        String dupId = repo.findDuplicateJobId(norm.url(), norm.portal(), norm.seekId());
        if (dupId != null) {
            return new AddJobResult(null, dupId);
        }
        CatalogJob created = repo.insertJob(
                new AddJobParams(
                        req.url().trim(),
                        norm.url(),
                        norm.portal(),
                        norm.label(),
                        norm.seekId(),
                        req.company().trim(),
                        req.role().trim(),
                        isBlank(req.location()) ? props.workbenchProfile().location().defaultLocation() : req.location().trim(),
                        isBlank(req.workType()) ? "Not specified" : req.workType().trim(),
                        isBlank(req.postedDate()) ? "" : req.postedDate().trim(),
                        isBlank(req.closesDate()) ? "" : req.closesDate().trim(),
                        isBlank(req.rawMeta()) ? "" : req.rawMeta().trim(),
                        req.intel() == null ? null : req.intel().toDomain()
                ),
                props.effectiveTodayIso(null)
        );
        return new AddJobResult(created, null);
    }

    public record AddJobResult(CatalogJob created, String duplicateJobId) {}

    public ScrapeRunReceipt scrapeSeek(ScrapeJobsRequest req) {
        if (!scrapeLock.compareAndSet(false, true)) {
            throw new ApiException(409, "SCRAPE_IN_PROGRESS", "Scrape already in progress");
        }
        long runId = 0L;
        try {
            int sinceDays = req != null && req.sinceDays() != null
                    ? Math.min(90, Math.max(1, req.sinceDays()))
                    : 14;
            boolean dryRun = req != null && Boolean.TRUE.equals(req.dryRun());
            String portal = (req != null && !isBlank(req.company())) ? req.company().trim() : "SEEK";

            runId = repo.createScrapeRun(portal, sinceDays, dryRun);
            List<Map<String, Object>> items = seekClient.fetchSearchItems(sinceDays);
            int[] counts = repo.applyScrapeItems(items, dryRun, props.effectiveTodayIso(null));
            return repo.finishScrapeRun(runId, "succeeded", counts[0], counts[1], counts[2], "");
        } catch (ApiException ex) {
            if (runId > 0) repo.finishScrapeRun(runId, "failed", 0, 0, 0, ex.getMessage());
            throw ex;
        } catch (Exception ex) {
            boolean timeout = containsTimeout(ex);
            if (runId > 0) {
                repo.finishScrapeRun(runId, timeout ? "timeout" : "failed", 0, 0, 0, ex.getMessage());
            }
            if (timeout) {
                throw new ApiException(504, "UPSTREAM_TIMEOUT", ex.getMessage());
            }
            throw new ApiException(500, "SCRAPE_FAILED", ex.getMessage());
        } finally {
            scrapeLock.set(false);
        }
    }

    public ApplicationRecord applyAndStoreEvidence(
            String jobId,
            String company,
            String role,
            String via,
            String appliedDate,
            String url,
            String scoreLabel,
            String status,
            String notes,
            List<MultipartFile> evidence
    ) {
        if (isBlank(company) || isBlank(role) || isBlank(via) || appliedDate == null || !appliedDate.trim().matches("\\d{4}-\\d{2}-\\d{2}")) {
            throw new ApiException(400, "INVALID_APPLICATION", "company, role, via, and ISO appliedDate are required");
        }
        List<MultipartFile> nonEmptyUploads = filterUploads(evidence);
        validateUploads(nonEmptyUploads);

        long appId = repo.createApplication(
                jobId,
                appliedDate.trim(),
                company.trim(),
                role.trim(),
                scoreLabel,
                status,
                via.trim(),
                url,
                notes
        );
        if (!nonEmptyUploads.isEmpty()) {
            persistUploads(appId, nonEmptyUploads);
        }
        return repo.getApplicationRecord(appId);
    }

    public List<EvidenceFile> uploadEvidence(long appId, List<MultipartFile> files) {
        if (appId < 1) {
            throw new ApiException(400, "INVALID_APPLICATION_ID", "Application ID must be positive integer");
        }
        if (!repo.applicationExists(appId)) {
            throw new ApiException(404, "APPLICATION_NOT_FOUND", "Application not found: " + appId);
        }
        List<MultipartFile> nonEmptyUploads = filterUploads(files);
        if (nonEmptyUploads.isEmpty()) {
            throw new ApiException(400, "EMPTY_UPLOAD", "At least one evidence file is required");
        }
        validateUploads(nonEmptyUploads);
        return persistUploads(appId, nonEmptyUploads);
    }

    public String validateEvidenceDownload(String filename) {
        if (isBlank(filename) || filename.contains("/") || filename.contains("\\") || filename.contains("..") || filename.indexOf('\0') >= 0) {
            throw new ApiException(400, "INVALID_FILENAME", "Invalid evidence filename");
        }
        String ext = extractExtension(filename);
        if (!ALLOWED_EVIDENCE_EXTS.contains(ext)) {
            throw new ApiException(400, "UNSUPPORTED_FILE_TYPE", "Disallowed evidence file extension");
        }
        return ext;
    }

    public EffortReport buildEffort(String fromParam, String toParam) {
        String todayIso = props.effectiveTodayIso(null);
        TypstEffortBuilder.DatePeriod defaults = TypstEffortBuilder.defaultMonthPeriod(LocalDate.parse(todayIso));
        String from = isBlank(fromParam) ? defaults.from() : fromParam.trim();
        String to = isBlank(toParam) ? defaults.to() : toParam.trim();
        if (!isValidIsoDate(from) || !isValidIsoDate(to) || from.compareTo(to) > 0) {
            throw new ApiException(400, "INVALID_DATE_RANGE", "from and to must be valid ISO dates with from <= to");
        }
        return repo.buildEffortReport(from, to, todayIso);
    }

    public EffortReportResponse toEffortResponse(EffortReport report) {
        List<EffortRowDto> rows = report.rows().stream()
                .map(r -> {
                    List<String> files = r.evidenceFiles();
                    List<EffortEvidenceLink> links = files.stream()
                            .map(f -> new EffortEvidenceLink(
                                    f,
                                    "/api/applications/" + r.num() + "/evidence/" + WorkbenchRepository.encodeUriComponent(f)
                            ))
                            .toList();
                    return new EffortRowDto(
                            r.num(),
                            r.date(),
                            r.dateBasis(),
                            r.company(),
                            r.role(),
                            r.status(),
                            r.via(),
                            r.reference(),
                            r.url(),
                            new EffortEvidenceSummary(files.isEmpty() ? "missing" : "present", files),
                            links
                    );
                })
                .toList();
        return new EffortReportResponse(
                report.from(),
                report.to(),
                report.generatedOn(),
                report.total(),
                report.withEvidence(),
                report.missingEvidence(),
                rows
        );
    }

    public EffortPdfResponse compileEffortPdf(String from, String to, boolean listOnly) {
        EffortReport report = buildEffort(from, to);
        WorkbenchProfile profile = props.workbenchProfile();
        WorkbenchProfile.ProfileOverrides ovr = effectiveOverrides();
        String candName = firstNonBlank(ovr.candidateName(), profile.candidate().fullName());
        String candContact = firstNonBlank(ovr.candidateContact(), profile.candidate().formattedContact());
        WorkbenchProfile.ReportPreset basePreset = profile.reportPreset();
        WorkbenchProfile.ReportPreset effectivePreset = new WorkbenchProfile.ReportPreset(
                basePreset.name(),
                basePreset.documentTitlePrefix(),
                firstNonBlank(ovr.reportHeading(), basePreset.heading()),
                firstNonBlank(ovr.reportFooter(), basePreset.footerLabel()),
                basePreset.maxBytes(),
                basePreset.localeRegion()
        );
        return typst.compileEffortPdf(report, props.resolvedDataDir(), listOnly, candName, candContact, effectivePreset);
    }

    public ProfileResponse getProfile() {
        WorkbenchProfile profile = props.workbenchProfile();
        WorkbenchProfile.ProfileOverrides ovr = effectiveOverrides();
        String effName = firstNonBlank(ovr.candidateName(), profile.candidate().fullName());
        String effContact = firstNonBlank(ovr.candidateContact(), profile.candidate().formattedContact());
        WorkbenchProfile.CandidateInfo baseCand = profile.candidate();
        ProfileCandidate candDto = new ProfileCandidate(
                effName,
                baseCand.firstName(),
                baseCand.lastName(),
                baseCand.email(),
                baseCand.phone(),
                effContact,
                firstNonBlank(ovr.candidateContact(), baseCand.shortLocation()),
                baseCand.portfolioUrl(),
                baseCand.github(),
                baseCand.visaStatus()
        );
        ProfileLocationLabels locLabels = new ProfileLocationLabels(
                profile.location().defaultLocation(),
                firstNonBlank(ovr.homeLabel(), profile.location().homeLabel()),
                firstNonBlank(ovr.metroLabel(), profile.location().metroLabel())
        );
        ProfileReportPreset reportDto = new ProfileReportPreset(
                profile.reportPreset().name(),
                profile.reportPreset().documentTitlePrefix(),
                firstNonBlank(ovr.reportHeading(), profile.reportPreset().heading()),
                firstNonBlank(ovr.reportFooter(), profile.reportPreset().footerLabel()),
                profile.reportPreset().maxBytes(),
                profile.reportPreset().localeRegion()
        );
        ProfilePortalConfig portalDto = new ProfilePortalConfig(
                profile.portal().defaultPortal(),
                profile.portal().seekSiteKey(),
                profile.portal().seekWhere()
        );
        Map<String, QuickApplyTemplateDto> tplMap = new java.util.LinkedHashMap<>();
        profile.quickApplyTemplates().forEach((k, v) -> tplMap.put(k, new QuickApplyTemplateDto(v.paragraphs(), v.pitch(), v.signOff())));
        ProfileOverridesDto ovrDto = new ProfileOverridesDto(
                ovr.candidateName(),
                ovr.candidateContact(),
                ovr.homeLabel(),
                ovr.metroLabel(),
                ovr.reportHeading(),
                ovr.reportFooter(),
                ovr.updatedAt()
        );
        return new ProfileResponse(
                profile.profileId(),
                candDto,
                locLabels,
                listResumeMeta(),
                reportDto,
                portalDto,
                new ProfileQuickApply(tplMap),
                ovrDto
        );
    }

    public ProfileResponse updateProfileSettings(ProfileSettingsUpdateRequest req) {
        if (req == null) {
            throw new ApiException(400, "INVALID_SETTINGS", "Request body is required");
        }
        WorkbenchProfile.ProfileOverrides updated = repo.upsertProfileOverrides(
                normalizeNullable(req.candidateName()),
                normalizeNullable(req.candidateContact()),
                normalizeNullable(req.homeLabel()),
                normalizeNullable(req.metroLabel()),
                normalizeNullable(req.reportHeading()),
                normalizeNullable(req.reportFooter())
        );
        this.cachedOverrides = updated;
        return getProfile();
    }

    private WorkbenchProfile.ProfileOverrides effectiveOverrides() {
        WorkbenchProfile.ProfileOverrides ovr = cachedOverrides;
        if (ovr == null) {
            ovr = repo.getProfileOverrides();
            cachedOverrides = ovr;
        }
        return ovr;
    }

    private static String normalizeNullable(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String firstNonBlank(String primary, String fallback) {
        return (primary != null && !primary.isBlank()) ? primary : fallback;
    }

    public boolean isAllowedResumeFilename(String filename) {
        if (filename == null || filename.isBlank()) return false;
        return props.workbenchProfile().resumes().stream().anyMatch(r -> r.file().equals(filename));
    }

    public Path resolveResumePath(String filename) {
        if (!isAllowedResumeFilename(filename)) return null;
        Path profileDir = props.resolvedProfileDir();
        if (profileDir != null) {
            Path p = profileDir.resolve("resumes").normalize().resolve(filename).normalize();
            if (p.startsWith(profileDir.resolve("resumes").normalize()) && Files.exists(p)) {
                return p;
            }
        }
        Path dataResumes = props.resolvedDataDir().resolve("resumes").normalize();
        Path dp = dataResumes.resolve(filename).normalize();
        if (dp.startsWith(dataResumes) && Files.exists(dp)) {
            return dp;
        }
        return null;
    }

    private List<ResumeFile> listResumeMeta() {
        List<WorkbenchProfile.ResumeDef> defs = props.workbenchProfile().resumes();
        List<ResumeFile> list = new ArrayList<>(defs.size());
        for (WorkbenchProfile.ResumeDef def : defs) {
            Path p = resolveResumePath(def.file());
            if (p != null) {
                try {
                    long size = Files.size(p);
                    String updated = Files.getLastModifiedTime(p).toInstant().toString();
                    list.add(new ResumeFile(def.key(), def.file(), def.subtitle(), "/api/resumes/" + def.file(), true, updated, size));
                    continue;
                } catch (IOException ignored) {}
            }
            list.add(new ResumeFile(def.key(), def.file(), def.subtitle(), "/api/resumes/" + def.file(), false, null, 0L));
        }
        return list;
    }

    private List<MultipartFile> filterUploads(List<MultipartFile> files) {
        if (files == null) return List.of();
        return files.stream()
                .filter(f -> f != null && f.getOriginalFilename() != null && !f.getOriginalFilename().isEmpty())
                .toList();
    }

    private void validateUploads(List<MultipartFile> uploads) {
        for (MultipartFile file : uploads) {
            if (file.getSize() > TypstEffortBuilder.MAX_WORKFORCE_BYTES) {
                throw new ApiException(413, "FILE_TOO_LARGE", "Evidence file exceeds 3 MiB limit");
            }
            sanitizeFilename(file.getOriginalFilename());
            if (file.getSize() <= 0) {
                throw new ApiException(400, "EMPTY_FILE", "Evidence file is empty");
            }
        }
    }

    private List<EvidenceFile> persistUploads(long appId, List<MultipartFile> uploads) {
        Path appEvDir = props.resolvedDataDir().resolve("evidence").resolve(String.valueOf(appId)).normalize();
        try {
            Files.createDirectories(appEvDir);
            int seq = repo.countEvidenceForApp(appId);
            List<EvidenceFile> saved = new ArrayList<>(uploads.size());
            MessageDigest md = MessageDigest.getInstance("SHA-256");

            for (MultipartFile file : uploads) {
                String[] extSlug = sanitizeFilename(file.getOriginalFilename());
                String ext = extSlug[0];
                String slug = extSlug[1];
                byte[] bytes = file.getBytes();
                if (bytes.length > TypstEffortBuilder.MAX_WORKFORCE_BYTES) {
                    throw new ApiException(413, "FILE_TOO_LARGE", "Evidence file exceeds 3 MiB limit");
                }
                seq += 1;
                String candidate = String.format("%02d-%s%s", seq, slug, ext);
                while (repo.evidenceFilenameExists(appId, candidate) || Files.exists(appEvDir.resolve(candidate))) {
                    seq += 1;
                    candidate = String.format("%02d-%s%s", seq, slug, ext);
                }
                Path dest = appEvDir.resolve(candidate).normalize();
                if (!dest.startsWith(appEvDir)) {
                    throw new ApiException(400, "INVALID_FILENAME", "Path traversal rejected");
                }
                Files.write(dest, bytes);
                String sha256 = HexFormat.of().formatHex(md.digest(bytes));
                String mime = (file.getContentType() == null || file.getContentType().isBlank())
                        ? MIME_BY_EXT.getOrDefault(ext, "application/octet-stream")
                        : file.getContentType();
                saved.add(repo.insertEvidenceFile(appId, candidate, appId + "/" + candidate, mime, bytes.length, sha256));
            }
            return saved;
        } catch (ApiException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new ApiException(500, "EVIDENCE_STORAGE_ERROR", "Failed to store evidence file: " + ex.getMessage());
        }
    }

    private static String[] sanitizeFilename(String rawFilename) {
        String trimmed = rawFilename == null ? "" : rawFilename.trim();
        if (trimmed.isEmpty() || trimmed.contains("/") || trimmed.contains("\\") || trimmed.contains("..") || trimmed.indexOf('\0') >= 0) {
            throw new ApiException(400, "INVALID_FILENAME", "Invalid evidence filename");
        }
        String ext = extractExtension(trimmed);
        if (!ALLOWED_EVIDENCE_EXTS.contains(ext)) {
            throw new ApiException(400, "UNSUPPORTED_FILE_TYPE", "Unsupported evidence extension: " + ext);
        }
        String base = trimmed.substring(0, trimmed.length() - ext.length());
        String slug = base.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("^-+|-+$", "");
        if (slug.isEmpty()) slug = "evidence";
        return new String[]{ext, slug};
    }

    private static String extractExtension(String filename) {
        int dot = filename.lastIndexOf('.');
        return dot < 0 ? "" : filename.substring(dot).toLowerCase(Locale.ROOT);
    }

    private static Comparator<CatalogJob> comparatorFor(String sort) {
        if (sort == null) return (_, _) -> 0;
        return switch (sort) {
            case "fit" -> Comparator.comparingDouble(CatalogJob::fitScore).reversed()
                    .thenComparing(Comparator.comparingDouble(CatalogJob::rating).reversed())
                    .thenComparing(Comparator.comparingDouble(CatalogJob::locScore).reversed());
            case "loc" -> Comparator.comparingDouble(CatalogJob::locScore).reversed()
                    .thenComparing(Comparator.comparingDouble(CatalogJob::rating).reversed())
                    .thenComparing(Comparator.comparingDouble(CatalogJob::fitScore).reversed());
            case "closes" -> Comparator.<CatalogJob, String>comparing(j -> j.closes().isEmpty() ? "9999-12-31" : j.closes())
                    .thenComparing(Comparator.comparingDouble(CatalogJob::rating).reversed());
            case "posted" -> Comparator.comparing(CatalogJob::posted, Comparator.reverseOrder())
                    .thenComparing(Comparator.comparingDouble(CatalogJob::rating).reversed());
            default -> (_, _) -> 0;
        };
    }

    private static boolean isValidIsoDate(String s) {
        if (s == null || !s.matches("\\d{4}-\\d{2}-\\d{2}")) return false;
        try {
            LocalDate.parse(s);
            return true;
        } catch (Exception ex) {
            return false;
        }
    }

    private static boolean containsTimeout(Throwable ex) {
        for (Throwable cur = ex; cur != null; cur = cur.getCause()) {
            if (cur instanceof HttpTimeoutException) return true;
        }
        return false;
    }

    private static boolean isBlank(String s) {
        return s == null || s.isBlank();
    }
}
