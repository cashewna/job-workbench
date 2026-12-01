package dev.khong.workbench.quarkus.dto;

import dev.khong.workbench.domain.CatalogCounts;
import dev.khong.workbench.domain.CatalogJob;
import dev.khong.workbench.domain.JdIntel;
import dev.khong.workbench.domain.ScoredJob;
import io.quarkus.runtime.annotations.RegisterForReflection;

import java.util.List;
import java.util.Map;

public final class WorkbenchDtos {
    private WorkbenchDtos() {}

    @RegisterForReflection
    public record HealthLiveResponse(String status) {}

    @RegisterForReflection
    public record HealthReadyResponse(String status, String db, String runtime) {}

    @RegisterForReflection
    public record ErrorResponse(String error, String code, Map<String, Object> details) {
        public ErrorResponse(String error, String code) {
            this(error, code, null);
        }
    }

    @RegisterForReflection
    public record DuplicateJobErrorResponse(String error, String code, String existingJobId) {}

    @RegisterForReflection
    public record ResumeFile(
            String key,
            String file,
            String subtitle,
            String href,
            boolean exists,
            String updatedAt,
            long sizeBytes
    ) {}

    @RegisterForReflection
    public record JobsCatalogResponse(
            String generatedAt,
            CatalogCounts counts,
            List<CatalogJob> jobs,
            int monthApplied,
            List<ResumeFile> resumes
    ) {}

    @RegisterForReflection
    public record JdIntelPayload(
            String salaryLabel,
            String teaser,
            List<String> bulletPoints,
            String classification,
            String subclassification,
            String workArrangement,
            String locationLabel,
            String resolvedLocation,
            Double fitScore,
            Double ofertaScore,
            String jdSummary,
            Boolean closed,
            Boolean licenceRisk,
            String source
    ) {
        public JdIntel toDomain() {
            return new JdIntel(
                    salaryLabel == null ? "" : salaryLabel,
                    teaser == null ? "" : teaser,
                    bulletPoints == null ? List.of() : bulletPoints,
                    List.of(),
                    classification == null ? "" : classification,
                    subclassification == null ? "" : subclassification,
                    workArrangement == null ? "" : workArrangement,
                    locationLabel == null ? "" : locationLabel,
                    resolvedLocation,
                    fitScore,
                    ofertaScore,
                    jdSummary == null ? "" : jdSummary,
                    Boolean.TRUE.equals(closed),
                    licenceRisk,
                    source == null ? "" : source
            );
        }
    }

    @RegisterForReflection
    public record ScoreJobInput(
            String url,
            String portal,
            String seekId,
            String company,
            String role,
            String location,
            String workType,
            String posted,
            String closes,
            String rawMeta,
            JdIntelPayload intel
    ) {}

    @RegisterForReflection
    public record ScoreJobsRequest(String todayIso, List<ScoreJobInput> jobs) {}

    @RegisterForReflection
    public record ScoreJobsResponse(List<ScoredJob> scored) {}

    @RegisterForReflection
    public record LookupJobRequest(String url) {}

    @RegisterForReflection
    public record LookupJobResponse(
            boolean fetched,
            String source,
            String reason,
            String canonicalUrl,
            String portal,
            String externalId,
            String role,
            String company,
            String location,
            String workType,
            String postedDate,
            String salaryLabel,
            String teaser,
            List<String> bulletPoints,
            String classification,
            String subclassification,
            String workArrangement,
            String pageTitle
    ) {}

    @RegisterForReflection
    public record AddJobRequest(
            String url,
            String company,
            String role,
            String location,
            String workType,
            String postedDate,
            String closesDate,
            String rawMeta,
            JdIntelPayload intel
    ) {}

    @RegisterForReflection
    public record ScrapeJobsRequest(Integer sinceDays, Boolean dryRun, String company) {}

    @RegisterForReflection
    public record ScrapeRunReceipt(
            long runId,
            String portal,
            int sinceDays,
            boolean dryRun,
            String status,
            int fetchedCount,
            int addedCount,
            int duplicateCount,
            String errorMessage,
            String startedAt,
            String finishedAt
    ) {}

    @RegisterForReflection
    public record UpdateTriageRequest(String triageStatus) {}

    @RegisterForReflection
    public record UpdateTriageResponse(String id, String triageStatus, String updatedAt) {}

    @RegisterForReflection
    public record StateUpdateResponse(int updated) {}

    @RegisterForReflection
    public record UpsertJobIntelRequest(
            String salaryLabel,
            String teaser,
            List<String> bulletPoints,
            String classification,
            String subclassification,
            String workArrangement,
            String locationLabel,
            String resolvedLocOvr,
            Double fitScoreOvr,
            Double ofertaScore,
            String jdSummary,
            Boolean closed,
            Boolean licenceRiskOvr,
            String source
    ) {
        public JdIntel toDomain() {
            return new JdIntel(
                    salaryLabel == null ? "" : salaryLabel,
                    teaser == null ? "" : teaser,
                    bulletPoints == null ? List.of() : bulletPoints,
                    List.of(),
                    classification == null ? "" : classification,
                    subclassification == null ? "" : subclassification,
                    workArrangement == null ? "" : workArrangement,
                    locationLabel == null ? "" : locationLabel,
                    resolvedLocOvr,
                    fitScoreOvr,
                    ofertaScore,
                    jdSummary == null ? "" : jdSummary,
                    Boolean.TRUE.equals(closed),
                    licenceRiskOvr,
                    (source == null || source.isBlank()) ? "workbench" : source
            );
        }
    }

    @RegisterForReflection
    public record EvidenceFile(
            long id,
            long applicationId,
            String filename,
            String storageRelPath,
            String mimeType,
            long sizeBytes,
            String sha256,
            String href,
            String createdAt
    ) {}

    @RegisterForReflection
    public record ApplicationRecord(
            long id,
            String jobId,
            String appliedDate,
            String company,
            String role,
            String scoreLabel,
            String status,
            String via,
            String url,
            String notes,
            String pdfStatus,
            String reportRef,
            List<EvidenceFile> evidence,
            String createdAt,
            String updatedAt
    ) {}

    @RegisterForReflection
    public record UploadEvidenceResponse(long applicationId, List<EvidenceFile> files) {}

    @RegisterForReflection
    public record EffortEvidenceSummary(String state, List<String> files) {}

    @RegisterForReflection
    public record EffortEvidenceLink(String file, String href) {}

    @RegisterForReflection
    public record EffortRowDto(
            int num,
            String date,
            String dateBasis,
            String company,
            String role,
            String status,
            String via,
            String reference,
            String url,
            EffortEvidenceSummary evidence,
            List<EffortEvidenceLink> evidenceLinks
    ) {}

    @RegisterForReflection
    public record EffortReportResponse(
            String from,
            String to,
            String generatedOn,
            int total,
            int withEvidence,
            int missingEvidence,
            List<EffortRowDto> rows
    ) {}

    @RegisterForReflection
    public record CompileEffortPdfRequest(String from, String to, Boolean listOnly) {}

    @RegisterForReflection
    public record EffortPdfResponse(
            String filename,
            String downloadUrl,
            long sizeBytes,
            boolean underLimit,
            boolean listOnly,
            boolean fallbackApplied,
            int total,
            int withEvidence,
            int missingEvidence
    ) {}

    @RegisterForReflection
    public record ProfileCandidate(
            String fullName,
            String firstName,
            String lastName,
            String email,
            String phone,
            String location,
            String shortLocation,
            String portfolioUrl,
            String github,
            String visaStatus
    ) {}

    @RegisterForReflection
    public record ProfileLocationLabels(String defaultLocation, String homeLabel, String metroLabel) {}

    @RegisterForReflection
    public record ProfileReportPreset(
            String name,
            String documentTitlePrefix,
            String heading,
            String footerLabel,
            int maxBytes,
            String localeRegion
    ) {}

    @RegisterForReflection
    public record ProfilePortalConfig(String defaultPortal, String seekSiteKey, String seekWhere) {}

    @RegisterForReflection
    public record QuickApplyTemplateDto(List<String> paragraphs, String pitch, String signOff) {}

    @RegisterForReflection
    public record ProfileQuickApply(Map<String, QuickApplyTemplateDto> templates) {}

    @RegisterForReflection
    public record ProfileOverridesDto(
            String candidateName,
            String candidateContact,
            String homeLabel,
            String metroLabel,
            String reportHeading,
            String reportFooter,
            String updatedAt
    ) {}

    @RegisterForReflection
    public record ProfileResponse(
            String profileId,
            ProfileCandidate candidate,
            ProfileLocationLabels locationLabels,
            List<ResumeFile> resumes,
            ProfileReportPreset reportPreset,
            ProfilePortalConfig portal,
            ProfileQuickApply quickApply,
            ProfileOverridesDto overrides
    ) {}

    @RegisterForReflection
    public record ProfileSettingsUpdateRequest(
            String candidateName,
            String candidateContact,
            String homeLabel,
            String metroLabel,
            String reportHeading,
            String reportFooter
    ) {}
}
