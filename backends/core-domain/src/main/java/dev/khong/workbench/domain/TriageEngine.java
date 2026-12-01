package dev.khong.workbench.domain;

import java.text.NumberFormat;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure Java classification, triage scoring, and catalog deduplication engine
 * matching career-ops/data/workbench/parser.mjs.
 */
public final class TriageEngine {

    private static final Pattern RETAIL_PRIMARY = Pattern.compile(
            "(?:\\bteam member\\b\\s*-|\\b(?:retail|sales assistant|sales associate|shop assistant|stylist|merchandising|store seasonal|showroom sales|customer service|retail consultant|retail professional|salesperson|stocktake|nightfill|checkout|cashier|storeperson|barista|crew member)\\b)",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern RETAIL_EXCLUDE = Pattern.compile(
            "\\b(it|support|technology deployment|software|developer|engineer|devops|admin|system)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern ADMIN_PRIMARY = Pattern.compile(
            "\\b(receptionist|admin(?:istrator|istration|istrative)?|office coordinator|data entry|secretary|guest services|front desk|team assistant|junior associate.*insurance|client support representative|workplace coordinator)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern ADMIN_EXCLUDE = Pattern.compile(
            "\\b(system administrator|systems administrator|network administrator|hr systems)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern RETAIL_SALES_FALLBACK = Pattern.compile(
            "\\b(retail.*sales|sales.*retail)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern NON_TECH_DOMAIN = Pattern.compile(
            "\\b(accountant|accounting|accounts payable|accounts receivable|bookkeeper|auditor|tax|payroll|clinical|nurse|nursing|medical|dental|doctor|pharmacist|physio|therapist|psychologist|healthcare|health|hospital|patient|pathology|pharmacy|radiolog(?:y|ist|rapher)|allied health|mental health|public health|biomedical|paramedic|midwife|optometrist|dietitian|support worker|social worker|youth worker|community services|nanny|babysitter|baggage handler|valet|aged care|ndis|disability support|childcare|early childhood|teacher|educator|tutor|traffic control|labourer|laborer|carpenter|electrician|plumber|welder|mechanic|forklift|warehouse|picker|packer|driver|delivery|cleaner|cleaning|housekeep(?:er|ing)|chef|cook|kitchen|waiter|waitress|hospitality|bartender|security guard|security officer|construction|scaffold(?:er|ing)?|concreter|painter|landscap(?:er|ing)|gardener|solicitor|lawyer|paralegal|real estate|property manager)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern NON_TECH_CLASSIFICATION = Pattern.compile(
            "^(Healthcare & Medical|Accounting|Trades & Services|Construction|Hospitality & Tourism|Manufacturing, Transport & Logistics|Community Services & Development|Legal|Real Estate & Property|Sport & Recreation|Farming, Animals & Conservation|Mining, Resources & Energy)$",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern TECH_ROLE = Pattern.compile(
            "\\bi\\.t\\.|\\b(?:it|software|developer|engineer|devops|sre|site reliability|sysadmin|system(?:s)? admin|network|cloud|cyber|security analyst|soc|data (?:analyst|engineer|scientist|analytics)|machine learning|ml|ai|artificial intelligence|full[- ]?stack|front[- ]?end|back[- ]?end|web dev|mobile dev|android|ios|qa|quality assurance|tester|testing|automation|service desk|help ?desk|desktop support|application support|technical support|support analyst|support technician|database|dba|sql|linux|unix|infrastructure|platform|ict|technology|tech|computer|programmer|coding|digital|scrum|agile|product (?:manager|owner|analyst)|business analyst|erp|sap|salesforce|servicenow|sharepoint|power bi|tableau|ux|ui|firmware|embedded|robotics|hardware|telecommunications)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern TECH_SUBC = Pattern.compile(
            "\\b(developers|programmers|engineering - software|help desk|it support|networks|systems administration|security|testing|quality assurance|database|business/systems analysts|web development|cloud|devops|data warehousing|architects|telecommunications|information & communication technology)\\b",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern SUPPORT_ROLE = Pattern.compile(
            "\\b(it support|service desk|help ?desk|desktop support|application support|technical support|support engineer|support analyst|support technician|systems engineer|system administrator|systems administrator|network|cloud support|software tester)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern IT_SUPPORT_TRACK_EXCLUDE = Pattern.compile(
            "\\b(devops|sre|software engineer|software developer|systems engineer)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern GRAD_OR_JUNIOR = Pattern.compile(
            "\\b(graduate|grad\\b|junior|intern|internship|trainee|entry[- ]level|associate|pathway)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern CASUAL_OR_PT = Pattern.compile("\\b(casual|part[- ]?time)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern ADMIN_AGY_TRIGGER = Pattern.compile("\\b(council|alstom|intern|product)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern FRESH_SOURCE = Pattern.compile("source:\\s*(?:Workforce Australia|LinkedIn|SEEK Graduates)", Pattern.CASE_INSENSITIVE);

    private static final Pattern CLEAN_TIMING_SOURCE = Pattern.compile("^source:\\s*[^;]+;\\s*", Pattern.CASE_INSENSITIVE);
    private static final Pattern CLEAN_TIMING_WORKTYPE = Pattern.compile(
            "^(?:full[- ]?time|part[- ]?time|casual|internship|entry level|contract|temp)(?:\\s*\\([^)]+\\))?\\s*,?\\s*",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern EXC_SALARY = Pattern.compile("^\\$Exc$", Pattern.CASE_INSENSITIVE);
    private static final Pattern TYPO_102K = Pattern.compile("\\$(\\d{5,6})\\.0k\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern ISO_DATE = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}$");

    private TriageEngine() {}

    public static ScoredJob classifyAndScore(JobInput entry, String todayIso, JdIntel jdInfo) {
        return classifyAndScore(entry, todayIso, jdInfo, ProfileLoader.defaultExample());
    }

    public static ScoredJob classifyAndScore(
            JobInput entry,
            String todayIso,
            JdIntel jdInfo,
            WorkbenchProfile profile
    ) {
        WorkbenchProfile effectiveProfile = profile == null ? ProfileLoader.defaultExample() : profile;
        String effectiveToday = (todayIso == null || todayIso.isBlank()) ? "2026-11-21" : todayIso;
        String role = safe(entry.role());
        String company = safe(entry.company());
        String workType = safe(entry.workType());
        String rawMeta = safe(entry.rawMeta());

        String cls = (jdInfo != null && jdInfo.classification() != null) ? jdInfo.classification() : "";
        String subc = (jdInfo != null && jdInfo.subclassification() != null) ? jdInfo.subclassification() : "";
        String sector = "Other";
        if (RETAIL_PRIMARY.matcher(role).find() && !RETAIL_EXCLUDE.matcher(role).find()) {
            sector = "Retail";
        } else if (ADMIN_PRIMARY.matcher(role).find() && !ADMIN_EXCLUDE.matcher(role).find()) {
            sector = "Office Admin";
        } else if (RETAIL_SALES_FALLBACK.matcher(role).find()) {
            sector = "Retail";
        } else if (!NON_TECH_DOMAIN.matcher(role).find()
                && !(!cls.isEmpty() && NON_TECH_CLASSIFICATION.matcher(cls).find())
                && (TECH_ROLE.matcher(role).find() || (!subc.isEmpty() && TECH_SUBC.matcher(subc).find()))) {
            sector = "Tech";
        }

        LocationScore loc = LocationScorer.score(entry.location(), role, jdInfo, effectiveProfile);
        FitScore fit = FitScorer.score(entry, sector, jdInfo);

        double rating;
        if (fit.fitScore() >= 3.8) {
            rating = round1(0.55 * fit.fitScore() + 0.45 * loc.locScore());
        } else {
            double weighted = round1(0.75 * fit.fitScore() + 0.25 * loc.locScore());
            rating = Math.min(round1(fit.fitScore() + 0.4), weighted);
        }
        if (loc.locScore() <= 2.8) {
            rating = Math.min(rating, round1(loc.locScore() + 0.5));
        }

        boolean isSupportRole = SUPPORT_ROLE.matcher(role).find();
        boolean isGraduateOrJunior = GRAD_OR_JUNIOR.matcher(role).find();

        String resumeTrack = "Tech";
        if ("Retail".equals(sector) || "Office Admin".equals(sector) || "Other".equals(sector)) {
            resumeTrack = "Retail & Admin";
        } else if (isSupportRole && !IT_SUPPORT_TRACK_EXCLUDE.matcher(role).find()) {
            resumeTrack = "IT Support";
        }

        String clMode = "quick";
        if ("Tech".equals(sector) && (!CASUAL_OR_PT.matcher(workType).find() || isGraduateOrJunior)) {
            clMode = "agy";
        } else if ("Office Admin".equals(sector) && ADMIN_AGY_TRIGGER.matcher(company + " " + role).find()) {
            clMode = "agy";
        }

        String timing;
        boolean urgent = false;
        String closes = safe(entry.closes());
        String posted = safe(entry.posted());
        if (!closes.isEmpty()) {
            timing = "Closes " + closes;
            Long days = daysBetween(effectiveToday, closes);
            if (days != null && days >= 0 && days <= 9) {
                urgent = true;
            }
        } else if (!posted.isEmpty()) {
            timing = "Posted " + posted;
        } else if (!rawMeta.isEmpty()) {
            String s = CLEAN_TIMING_SOURCE.matcher(rawMeta).replaceFirst("");
            s = CLEAN_TIMING_WORKTYPE.matcher(s).replaceFirst("").trim();
            timing = s.isEmpty() ? "Active listing" : s;
        } else {
            timing = "Active listing";
        }

        boolean notClosed = jdInfo == null || !jdInfo.closed();
        boolean fresh = notClosed && (
                (!posted.isEmpty() && posted.compareTo("2026-11-06") >= 0)
                        || (!closes.isEmpty() && closes.compareTo(effectiveToday) >= 0)
                        || FRESH_SOURCE.matcher(rawMeta).find()
        );

        String rawSal = (jdInfo != null && jdInfo.salaryLabel() != null && !EXC_SALARY.matcher(jdInfo.salaryLabel()).find())
                ? jdInfo.salaryLabel()
                : "";
        String cleanSalary = cleanSalaryLabel(rawSal);

        List<String> noteParts = new ArrayList<>();
        if (!loc.transitNote().isEmpty()) noteParts.add(loc.transitNote());
        if (!cleanSalary.isEmpty()) noteParts.add(cleanSalary);
        if (jdInfo != null && jdInfo.workArrangement() != null && !jdInfo.workArrangement().isEmpty()) {
            noteParts.add(jdInfo.workArrangement());
        }
        if (jdInfo != null && jdInfo.jdSummary() != null && !jdInfo.jdSummary().isEmpty()) {
            noteParts.add(jdInfo.jdSummary());
        } else if (!fit.reason().isEmpty()) {
            noteParts.add(fit.reason());
        } else if (jdInfo != null && jdInfo.teaser() != null && !jdInfo.teaser().isEmpty()) {
            String t = jdInfo.teaser();
            noteParts.add(t.length() > 140 ? t.substring(0, 140) : t);
        } else if ("Retail".equals(sector)) {
            noteParts.add(effectiveProfile.fit().summaryNotes().retail());
        } else if ("Office Admin".equals(sector)) {
            noteParts.add(effectiveProfile.fit().summaryNotes().officeAdmin());
        } else if ("Other".equals(sector)) {
            noteParts.add("Outside target sectors (Tech / Office Admin / Retail)");
        } else if ("IT Support".equals(resumeTrack)) {
            noteParts.add(effectiveProfile.fit().summaryNotes().itSupport());
        } else {
            noteParts.add(effectiveProfile.fit().summaryNotes().tech());
        }

        if (UrlCanonicalizer.isUndisclosedCompany(company)) {
            noteParts.add("Undisclosed employer");
        }

        return new ScoredJob(
                sector,
                loc.resolvedLocation(),
                loc.hills(),
                loc.metroCbd(),
                loc.locScore(),
                fit.fitScore(),
                fit.licenceRisk(),
                rating,
                cleanSalary,
                resumeTrack,
                clMode,
                timing,
                urgent,
                fresh,
                String.join(" \u00b7 ", noteParts)
        );
    }

    public static CatalogResult buildJobsCatalogFromMarkdown(
            String pipelineMd,
            String trackerMd,
            String todayIso,
            JdIntelRegistry registry
    ) {
        return buildJobsCatalogFromMarkdown(pipelineMd, trackerMd, todayIso, registry, ProfileLoader.defaultExample());
    }

    public static CatalogResult buildJobsCatalogFromMarkdown(
            String pipelineMd,
            String trackerMd,
            String todayIso,
            JdIntelRegistry registry,
            WorkbenchProfile profile
    ) {
        List<JobInput> entries = PipelineParser.parsePipelineText(pipelineMd);
        TrackerIndex tracker = PipelineParser.parseTrackerText(trackerMd);
        return buildJobsCatalog(entries, tracker, todayIso, registry, profile);
    }

    public static CatalogResult buildJobsCatalog(
            List<JobInput> rawEntries,
            TrackerIndex tracker,
            String todayIso,
            JdIntelRegistry registry
    ) {
        return buildJobsCatalog(rawEntries, tracker, todayIso, registry, ProfileLoader.defaultExample());
    }

    public static CatalogResult buildJobsCatalog(
            List<JobInput> rawEntries,
            TrackerIndex tracker,
            String todayIso,
            JdIntelRegistry registry,
            WorkbenchProfile profile
    ) {
        TrackerIndex effectiveTracker = tracker == null ? TrackerIndex.EMPTY : tracker;
        JdIntelRegistry effectiveRegistry = registry == null ? JdIntelRegistry.EMPTY : registry;
        WorkbenchProfile effectiveProfile = profile == null ? ProfileLoader.defaultExample() : profile;

        Map<String, MutableCatalogJob> bySeek = new HashMap<>();
        Map<String, MutableCatalogJob> byTitle = new HashMap<>();
        List<MutableCatalogJob> merged = new ArrayList<>();

        for (JobInput raw : rawEntries) {
            JdIntel jdInfo = lookupJdIntel(raw, effectiveRegistry);
            ScoredJob scored = classifyAndScore(raw, todayIso, jdInfo, effectiveProfile);
            JobLink linkObj = new JobLink(raw.linkLabel(), raw.portal(), raw.url());

            MutableCatalogJob existing = null;
            if (raw.seekId() != null && bySeek.containsKey(raw.seekId())) {
                existing = bySeek.get(raw.seekId());
            } else if (!UrlCanonicalizer.isUndisclosedCompany(raw.company())) {
                String ck = UrlCanonicalizer.normKey(raw.company(), raw.role());
                if (byTitle.containsKey(ck)) {
                    existing = byTitle.get(ck);
                }
            }

            if (existing != null) {
                boolean hasUrl = existing.links.stream().anyMatch(l -> l.url().equals(linkObj.url()));
                if (!hasUrl) {
                    existing.links.add(linkObj);
                }
                if (existing.closes.isEmpty() && raw.closes() != null && !raw.closes().isEmpty()) {
                    existing.closes = raw.closes();
                    existing.timing = scored.timing();
                    existing.urgent = scored.urgent();
                }
                existing.fresh = existing.fresh || scored.fresh();
                continue;
            }

            TrackerMatch tr = matchTracker(raw, effectiveTracker);
            String id = UrlCanonicalizer.makeJobId(raw.seekId(), raw.portal(), raw.url(), raw.company(), raw.role());
            String triageStatus = (raw.triageStatus() == null || raw.triageStatus().isBlank()) ? "Todo" : raw.triageStatus();

            MutableCatalogJob rec = new MutableCatalogJob(
                    id,
                    scored.sector(),
                    raw.company(),
                    raw.role(),
                    scored.resolvedLocation(),
                    scored.hills(),
                    scored.metroCbd(),
                    raw.workType(),
                    scored.salary(),
                    scored.timing(),
                    safe(raw.posted()),
                    safe(raw.closes()),
                    scored.urgent(),
                    scored.fresh(),
                    scored.locScore(),
                    scored.fitScore(),
                    scored.licenceRisk(),
                    scored.rating(),
                    scored.resumeTrack(),
                    scored.clMode(),
                    scored.note(),
                    triageStatus,
                    tr != null ? tr.num() : null,
                    tr != null ? tr.status() : null,
                    new ArrayList<>(List.of(linkObj))
            );

            if (raw.seekId() != null && !raw.seekId().isEmpty()) {
                bySeek.put(raw.seekId(), rec);
            }
            if (!UrlCanonicalizer.isUndisclosedCompany(raw.company())) {
                byTitle.put(UrlCanonicalizer.normKey(raw.company(), raw.role()), rec);
            }
            merged.add(rec);
        }

        merged.sort(CATALOG_COMPARATOR);

        List<CatalogJob> finalJobs = new ArrayList<>(merged.size());
        int freshCount = 0;
        int techCount = 0;
        int officeAdminCount = 0;
        int retailCount = 0;
        int otherCount = 0;
        int hillsCount = 0;
        int metroCbdCount = 0;
        int urgentCount = 0;

        for (MutableCatalogJob m : merged) {
            CatalogJob job = m.toImmutable();
            finalJobs.add(job);
            if (job.fresh()) freshCount++;
            switch (job.sector()) {
                case "Tech" -> techCount++;
                case "Office Admin" -> officeAdminCount++;
                case "Retail" -> retailCount++;
                case "Other" -> otherCount++;
                default -> {}
            }
            if (job.hills()) hillsCount++;
            if (job.metroCbd()) metroCbdCount++;
            if (job.urgent()) urgentCount++;
        }

        CatalogCounts counts = new CatalogCounts(
                finalJobs.size(),
                freshCount,
                techCount,
                officeAdminCount,
                retailCount,
                otherCount,
                hillsCount,
                metroCbdCount,
                urgentCount
        );
        return new CatalogResult(Instant.now().toString(), counts, finalJobs);
    }

    private static JdIntel lookupJdIntel(JobInput entry, JdIntelRegistry registry) {
        if (registry == null) return null;
        if (entry.seekId() != null && registry.bySeekId() != null && registry.bySeekId().containsKey(entry.seekId())) {
            return registry.bySeekId().get(entry.seekId());
        }
        String wfaId = UrlCanonicalizer.extractWfaId(entry.url());
        if (wfaId != null && registry.byWfaId() != null && registry.byWfaId().containsKey(wfaId)) {
            return registry.byWfaId().get(wfaId);
        }
        String liId = UrlCanonicalizer.extractLiId(entry.url());
        if (liId != null && registry.byLiId() != null && registry.byLiId().containsKey(liId)) {
            return registry.byLiId().get(liId);
        }
        return null;
    }

    private static TrackerMatch matchTracker(JobInput raw, TrackerIndex tracker) {
        String s1 = UrlCanonicalizer.stripTrailingSlash(raw.url());
        TrackerMatch m = tracker.byUrl().get(s1);
        if (m != null) return m;
        String s2 = UrlCanonicalizer.stripQueryAndTrailingSlash(raw.url());
        m = tracker.byUrl().get(s2);
        if (m != null) return m;
        if (raw.seekId() != null) {
            m = tracker.bySeekId().get(raw.seekId());
            if (m != null) return m;
        }
        String wfaId = UrlCanonicalizer.extractWfaId(raw.url());
        if (wfaId != null) {
            m = tracker.byWfaId().get(wfaId);
            if (m != null) return m;
        }
        return tracker.byCompanyRole().get(UrlCanonicalizer.normKey(raw.company(), raw.role()));
    }

    private static final Comparator<MutableCatalogJob> CATALOG_COMPARATOR = (a, b) -> {
        int c = Double.compare(b.rating, a.rating);
        if (c != 0) return c;
        c = Double.compare(b.fitScore, a.fitScore);
        if (c != 0) return c;
        c = Double.compare(b.locScore, a.locScore);
        if (c != 0) return c;
        if (a.urgent != b.urgent) return a.urgent ? -1 : 1;
        String ac = a.closes.isEmpty() ? "9999-12-31" : a.closes;
        String bc = b.closes.isEmpty() ? "9999-12-31" : b.closes;
        c = ac.compareTo(bc);
        if (c != 0) return c;
        return b.posted.compareTo(a.posted);
    };

    private static String cleanSalaryLabel(String rawSal) {
        if (rawSal == null || rawSal.isEmpty()) return "";
        Matcher m = TYPO_102K.matcher(rawSal);
        if (!m.find()) return rawSal;
        m.reset();
        StringBuilder sb = new StringBuilder();
        NumberFormat nf = NumberFormat.getIntegerInstance(Locale.ENGLISH);
        while (m.find()) {
            long num = Long.parseLong(m.group(1));
            m.appendReplacement(sb, Matcher.quoteReplacement("$" + nf.format(num)));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    private static Long daysBetween(String dateA, String dateB) {
        if (!ISO_DATE.matcher(dateA).matches() || !ISO_DATE.matcher(dateB).matches()) return null;
        try {
            return ChronoUnit.DAYS.between(LocalDate.parse(dateA), LocalDate.parse(dateB));
        } catch (RuntimeException ex) {
            return null;
        }
    }

    private static double round1(double v) {
        return Math.round(v * 10.0) / 10.0;
    }

    private static String safe(String s) {
        return s == null ? "" : s;
    }

    private static final class MutableCatalogJob {
        final String id;
        final String sector;
        final String company;
        final String role;
        final String location;
        final boolean hills;
        final boolean metroCbd;
        final String workType;
        final String salary;
        String timing;
        final String posted;
        String closes;
        boolean urgent;
        boolean fresh;
        final double locScore;
        final double fitScore;
        final boolean licenceRisk;
        final double rating;
        final String resumeTrack;
        final String clMode;
        final String note;
        final String triageStatus;
        final Integer trackerNum;
        final String trackerStatus;
        final List<JobLink> links;

        MutableCatalogJob(
                String id, String sector, String company, String role, String location,
                boolean hills, boolean metroCbd, String workType, String salary,
                String timing, String posted, String closes, boolean urgent, boolean fresh,
                double locScore, double fitScore, boolean licenceRisk, double rating,
                String resumeTrack, String clMode, String note, String triageStatus,
                Integer trackerNum, String trackerStatus, List<JobLink> links
        ) {
            this.id = id;
            this.sector = sector;
            this.company = company;
            this.role = role;
            this.location = location;
            this.hills = hills;
            this.metroCbd = metroCbd;
            this.workType = workType;
            this.salary = salary;
            this.timing = timing;
            this.posted = posted;
            this.closes = closes;
            this.urgent = urgent;
            this.fresh = fresh;
            this.locScore = locScore;
            this.fitScore = fitScore;
            this.licenceRisk = licenceRisk;
            this.rating = rating;
            this.resumeTrack = resumeTrack;
            this.clMode = clMode;
            this.note = note;
            this.triageStatus = triageStatus;
            this.trackerNum = trackerNum;
            this.trackerStatus = trackerStatus;
            this.links = links;
        }

        CatalogJob toImmutable() {
            return new CatalogJob(
                    id, sector, company, role, location, hills, metroCbd, workType, salary,
                    timing, posted, closes, urgent, fresh, locScore, fitScore, licenceRisk,
                    rating, resumeTrack, clMode, note, triageStatus, trackerNum, trackerStatus,
                    List.copyOf(links)
            );
        }
    }
}
