package dev.khong.workbench.domain;

import java.util.regex.Pattern;

/**
 * Scores JD fit strictly against cv.md, article-digest.md, config/profile.yml, and modes/_profile.md.
 * Exact parity with career-ops/data/workbench/parser.mjs scoreFitFromJd().
 */
public final class FitScorer {

    private static final Pattern LICENCE_DEALBREAKER = Pattern.compile(
            "\\b(?:driver['\\u2019]?s?\\s+licen[cs]e|valid\\s+licen[cs]e|current\\s+licen[cs]e|own\\s+(?:car|vehicle)|mobile\\s+computer\\s+repair|home\\s+it\\s+support)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern BROTHEL = Pattern.compile("\\bbrothel\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern NON_ENGLISH = Pattern.compile("\\b(?:arabic|mandarin|cantonese)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern PHD = Pattern.compile("\\bphd\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern PROPRIETARY_TECH = Pattern.compile(
            "\\b(?:ichris|chris21|iwf21|sap\\b|s/4hana|dynamics 365|d365|ab initio|outsystems|jobpac|payapps|servicenow|citrix|best practice knowledge|fpga|quantitative research)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern MASTERS_INDUSTRY = Pattern.compile("\\bmasters\\s*\\+\\s*industry experience", Pattern.CASE_INSENSITIVE);

    private static final Pattern SUPPORT_ROLE = Pattern.compile(
            "\\b(it support|service desk|help ?desk|desktop support|application support|technical support|support engineer|support analyst|support technician|systems engineer|system administrator|systems administrator|network|it business support|cloud support|software tester)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern GRAD_OR_JUNIOR = Pattern.compile(
            "\\b(graduate|grad\\b|junior|intern|internship|trainee|entry[- ]level|associate|pathway|graduates? encouraged|open to graduates|work experience is not essential|no experience required|kick[- ]?start your (?:it|career|software)|first[- ]line it support|level 1 support analyst|technical support rotation)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern RESCUED_ENTRY = Pattern.compile(
            "\\b(graduates? encouraged|open to graduates|work experience is not essential|no experience required|kick[- ]?start your (?:it|career|software)|first[- ]line it support|level 1 support analyst|technical support rotation|trainee(?:ship)?)\\b",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern NON_TECH_SUBC = Pattern.compile(
            "^(Event Management|Account & Relationship Management|Sales Representatives/Consultants|Product Management & Development)$",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern NON_TECH_GRAD_ROLE = Pattern.compile(
            "\\b(business development graduate|mainfreight graduate|national events intern|revenue product operations|insurance product|client partner intern)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern GIG_BUILD_IT = Pattern.compile("\\bbuild your own it business\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern GIG_QA_RATER = Pattern.compile("\\bquality assurance rater\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern GIG_HOURLY = Pattern.compile("\\$23\\s*per\\s*hour", Pattern.CASE_INSENSITIVE);

    private static final Pattern SENIOR_ROLE_TITLE = Pattern.compile(
            "\\b(senior|lead|principal|staff|architect|manager|head of|mid[- ]level|iii\\b|ii\\b|level 3|level 2-3|l2/l3|l2/3)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern SENIOR_JD_BODY = Pattern.compile(
            "\\b(senior (?:engineer|developer|consultant|analyst|sysadmin|system|support)|lead (?:a high|engineer|developer|tester|analyst)|principal engineer|staff engineer|mid[- ]level|level 3 support|level 2-3 support|l2/l3|3\\+\\s*(?:years|yrs)|4\\+\\s*(?:years|yrs)|5\\+\\s*(?:years|yrs)|5-7\\s*(?:years|yrs)|2-4\\s*(?:years|yrs))\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern COMMERCIAL_EXP = Pattern.compile(
            "\\b(1-3\\+?\\s*(?:years|yrs)|1-2\\s*(?:years|yrs)|2-3\\s*(?:years|yrs)|2\\+\\s*(?:years|yrs)|experienced (?:devops|software|dental|and capable))\\b",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern RETAIL_POS = Pattern.compile("electronics|tech|optus|jaycar|casual|part[- ]?time|team member|sales assistant|sales associate", Pattern.CASE_INSENSITIVE);
    private static final Pattern RETAIL_LUXURY = Pattern.compile("luxury|rolex|hermes|dior|montblanc|rebecca vallance|et al|experienced fashion|timepieces", Pattern.CASE_INSENSITIVE);
    private static final Pattern RETAIL_MANAGER = Pattern.compile("\\b(?:store|assistant|floor) manager\\b", Pattern.CASE_INSENSITIVE);

    private static final Pattern ADMIN_POS = Pattern.compile("junior|data entry|business support|project admin|coordinator|receptionist|client support|administration officer", Pattern.CASE_INSENSITIVE);
    private static final Pattern ADMIN_MED = Pattern.compile("medical|dental|hospital|ivf|veterinary|vet\\b|hair|spa", Pattern.CASE_INSENSITIVE);
    private static final Pattern ADMIN_SPEC = Pattern.compile("\\bprocurement\\b|\\bsales support & logistics\\b|\\bhr administrator\\b|\\bfinance administration\\b", Pattern.CASE_INSENSITIVE);

    private static final Pattern TECH_OVERLAP = Pattern.compile("\\b(devops|sre|site reliability|systems? (?:engineer|administrator)|rust|java|typescript|node|postgres|linux|kubernetes|k8s|docker|argo|terraform|ci/cd)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern DOTNET_MISMATCH = Pattern.compile("(?:\\bc#|(?<![a-z0-9])\\.net\\b|\\bblazor\\b|\\bazure devops\\b|\\bshopify plus\\b|\\bsccm\\b|\\bintune\\b)", Pattern.CASE_INSENSITIVE);
    private static final Pattern JAVA_RUST_LINUX = Pattern.compile("\\b(java|rust|linux)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern CASUAL_PART_TIME = Pattern.compile("\\b(casual|part[- ]?time)\\b", Pattern.CASE_INSENSITIVE);

    private static final Pattern ROSTER_24_7 = Pattern.compile("\\b24/7 rotating roster|overnight shifts\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern SCHEDULE_5_DAYS = Pattern.compile("\\b10am-6:30pm\\b|\\b5 days per week in the office\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern GOV_CLERK = Pattern.compile("\\bclerk grade 5/6\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern JUNIOR_WORD = Pattern.compile("\\bjunior\\b", Pattern.CASE_INSENSITIVE);

    private static final Pattern FIELD_TRAVEL_RISK = Pattern.compile(
            "\\b(?:field\\s+(?:support|technician|engineer)|on-?site\\s+(?:it\\s+)?support\\s+(?:to|across)\\s+(?:school\\s+|our\\s+secure\\s+)?(?:clients?|client\\s+environments?|customer\\s+environments?)|diverse\\s+customer\\s+environments\\s+every\\s+day|client\\s+sites?\\s+in\\s+greater\\s+sydney|travel\\s+to\\s+other\\s+(?:metropolitan\\s+sydney\\s+)?offices|regional\\s+travel)\\b",
            Pattern.CASE_INSENSITIVE
    );

    private FitScorer() {}

    public static FitScore score(JobInput entry, String sector, JdIntel jdInfo) {
        StringBuilder jdBuilder = new StringBuilder();
        StringBuilder compBuilder = new StringBuilder();
        if (jdInfo != null) {
            appendPart(jdBuilder, jdInfo.teaser());
            for (String b : jdInfo.safeBulletPoints()) appendPart(jdBuilder, b);
            appendPart(jdBuilder, jdInfo.jdSummary());
            for (String c : jdInfo.safeCriteria()) appendPart(jdBuilder, c);

            appendPart(compBuilder, jdInfo.salaryLabel());
            appendPart(compBuilder, jdInfo.teaser());
            appendPart(compBuilder, String.join(" ", jdInfo.safeBulletPoints()));
        }
        String jdText = jdBuilder.toString();
        String role = entry.role() == null ? "" : entry.role();
        String fullText = role + " " + jdText;
        String compText = compBuilder.toString();
        String subc = jdInfo != null && jdInfo.subclassification() != null ? jdInfo.subclassification() : "";

        if (jdInfo != null && jdInfo.fitScore() != null) {
            double clamped = clampScore(jdInfo.fitScore());
            String summary = jdInfo.jdSummary() == null ? "" : jdInfo.jdSummary();
            return new FitScore(clamped, summary, Boolean.TRUE.equals(jdInfo.licenceRisk()));
        }

        if (jdInfo != null && jdInfo.closed()) {
            return new FitScore(1.5, "Listing closed / expired", Boolean.TRUE.equals(jdInfo.licenceRisk()));
        }
        if (LICENCE_DEALBREAKER.matcher(fullText).find()) {
            return new FitScore(1.4, "Requires driver's licence / own vehicle or mobile home visits", true);
        }
        if (BROTHEL.matcher(jdText).find()) {
            return new FitScore(1.2, "Outside target workplaces (adult venue)", false);
        }
        if (NON_ENGLISH.matcher(fullText).find()) {
            return new FitScore(1.6, "Requires fluent non-English language not in cv.md", false);
        }
        if (PHD.matcher(fullText).find()) {
            return new FitScore(1.8, "PhD-level research internship", false);
        }
        if (PROPRIETARY_TECH.matcher(fullText).find()) {
            return new FitScore(2.0, "Specialist enterprise/proprietary platform not in cv.md", false);
        }
        if (MASTERS_INDUSTRY.matcher(fullText).find()) {
            return new FitScore(2.2, "Requires Masters + asset-finance industry experience", false);
        }

        CompBand comp = CompBandParser.parse(compText);
        boolean isSupportRole = SUPPORT_ROLE.matcher(role).find();
        boolean isGraduateOrJunior = GRAD_OR_JUNIOR.matcher(fullText).find();
        boolean isExplicitlyRescuedEntry = RESCUED_ENTRY.matcher(fullText).find();

        if (("Tech".equals(sector) || "Other".equals(sector))
                && (NON_TECH_SUBC.matcher(subc).find() || NON_TECH_GRAD_ROLE.matcher(role).find())) {
            return new FitScore(2.5, "Non-software/support graduate or sales/events stream", false);
        }
        if (GIG_BUILD_IT.matcher(jdText).find() || GIG_QA_RATER.matcher(role).find() || GIG_HOURLY.matcher(compText).find()) {
            return new FitScore(2.4, "Piecework / independent contractor gig rather than salaried/support career path", false);
        }

        boolean isSeniorRoleTitle = SENIOR_ROLE_TITLE.matcher(role).find();
        boolean isSeniorJdBody = SENIOR_JD_BODY.matcher(jdText).find();
        boolean isSeniorJd = !isExplicitlyRescuedEntry && (isSeniorRoleTitle || isSeniorJdBody);
        boolean isCommercialExpJd = !isExplicitlyRescuedEntry
                && !"Retail".equals(sector)
                && COMMERCIAL_EXP.matcher(fullText).find();

        double fitScore = 4.2;
        String reason = "";

        if ("Retail".equals(sector)) {
            fitScore = 4.7;
            if (RETAIL_POS.matcher(fullText).find()) fitScore += 0.2;
            if (RETAIL_LUXURY.matcher(fullText).find()) fitScore -= 0.6;
            if (RETAIL_MANAGER.matcher(role).find()) fitScore -= 0.7;
        } else if ("Office Admin".equals(sector)) {
            fitScore = 4.2;
            if (ADMIN_POS.matcher(fullText).find()) fitScore += 0.2;
            if (ADMIN_MED.matcher(fullText).find()) fitScore -= 0.4;
            if (ADMIN_SPEC.matcher(role).find()) fitScore -= 0.5;
        } else if ("Other".equals(sector)) {
            fitScore = 2.2;
            reason = "Outside target sectors (Tech / Office Admin / Retail)";
        } else {
            if (isExplicitlyRescuedEntry) {
                fitScore = 4.7;
                reason = "JD explicitly welcomes graduates / entry-level applicants";
            } else if (isGraduateOrJunior) {
                fitScore = 4.6;
            } else if (isSupportRole) {
                fitScore = 4.4;
            } else {
                fitScore = 3.8;
            }

            if (TECH_OVERLAP.matcher(fullText).find()) {
                fitScore += 0.2;
            }
            if (DOTNET_MISMATCH.matcher(fullText).find()) {
                fitScore -= JAVA_RUST_LINUX.matcher(fullText).find() ? 0.2 : 0.4;
            }
            if (CASUAL_PART_TIME.matcher(entry.workType() == null ? "" : entry.workType()).find()) {
                fitScore += 0.1;
            }
        }

        if (!"Retail".equals(sector) && isSeniorJd) {
            fitScore = Math.min(fitScore - 0.8, 2.5);
        } else if (isCommercialExpJd) {
            fitScore = Math.min(fitScore - 0.6, 3.0);
        }

        if (ROSTER_24_7.matcher(fullText).find()) fitScore -= 0.4;
        if (SCHEDULE_5_DAYS.matcher(fullText).find() && "Tech".equals(sector)) fitScore -= 0.2;

        boolean isExplicitGovJunior = GOV_CLERK.matcher(fullText).find() && JUNIOR_WORD.matcher(role).find();
        if ("senior".equals(comp.band()) && !isGraduateOrJunior) {
            fitScore = Math.min(fitScore, 2.2);
            reason = "Senior/specialist pay band (" + comp.detail() + ")";
        } else if ("mid".equals(comp.band()) && !isExplicitGovJunior && !isGraduateOrJunior) {
            fitScore = Math.min(fitScore, 2.6);
            reason = "Mid/senior pay band (" + comp.detail() + ")";
        } else if ("mid".equals(comp.band()) && !isExplicitGovJunior && isGraduateOrJunior) {
            fitScore = Math.min(fitScore, 2.8);
            reason = "Pay band (" + comp.detail() + ") implies commercial experience";
        }

        boolean hasFieldTravelRisk = FIELD_TRAVEL_RISK.matcher(fullText).find();
        boolean licenceRisk = false;
        if (hasFieldTravelRisk) {
            licenceRisk = true;
            fitScore = Math.min(fitScore - 1.2, 2.8);
            if (reason.isEmpty()) {
                reason = "Multi-site / field travel: verify driver's licence requirement";
            }
        }

        return new FitScore(clampScore(fitScore), reason, licenceRisk);
    }

    private static double clampScore(double val) {
        double rounded = Math.round(val * 10.0) / 10.0;
        return Math.max(1.2, Math.min(5.0, rounded));
    }

    private static void appendPart(StringBuilder sb, String part) {
        if (part != null && !part.isEmpty()) {
            if (!sb.isEmpty()) sb.append(' ');
            sb.append(part);
        }
    }
}
