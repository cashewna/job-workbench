use crate::domain::fit::score_fit_from_jd;
use crate::domain::location::score_location_with_profile;
use crate::domain::pipeline_parser::{parse_pipeline_text, parse_tracker_text};
use crate::domain::profile::{CompiledProfile, default_example_profile};
use crate::domain::types::{
    CatalogCounts, CatalogJob, ClMode, JdIntel, JdIntelRegistry, JobInput, JobLink, ResumeTrack,
    ScoredJob, Sector, TrackerIndex, TrackerMatch, TriageStatus,
};
use crate::domain::url::{
    extract_li_id, extract_wfa_id, is_undisclosed_company, make_job_id, norm_key,
    strip_query_and_trailing_slash, strip_trailing_slash,
};
use chrono::{NaiveDate, Utc};
use regex::{Captures, Regex};
use serde::Serialize;
use std::cmp::Ordering;
use std::collections::HashMap;
use std::sync::LazyLock;

static RETAIL_PRIMARY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:\bteam member\b\s*-|\b(?:retail|sales assistant|sales associate|shop assistant|stylist|merchandising|store seasonal|showroom sales|customer service|retail consultant|retail professional|salesperson|stocktake|nightfill|checkout|cashier|storeperson|barista|crew member)\b)")
        .unwrap()
});
static RETAIL_EXCLUDE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(it|support|technology deployment|software|developer|engineer|devops|admin|system)\b")
        .unwrap()
});
static ADMIN_PRIMARY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(receptionist|admin(?:istrator|istration|istrative)?|office coordinator|data entry|secretary|guest services|front desk|team assistant|junior associate.*insurance|client support representative|workplace coordinator)\b")
        .unwrap()
});
static ADMIN_EXCLUDE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(system administrator|systems administrator|network administrator|hr systems)\b")
        .unwrap()
});
static RETAIL_SALES_FALLBACK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(retail.*sales|sales.*retail)\b").unwrap());
static NON_TECH_DOMAIN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(accountant|accounting|accounts payable|accounts receivable|bookkeeper|auditor|tax|payroll|clinical|nurse|nursing|medical|dental|doctor|pharmacist|physio|therapist|psychologist|healthcare|health|hospital|patient|pathology|pharmacy|radiolog(?:y|ist|rapher)|allied health|mental health|public health|biomedical|paramedic|midwife|optometrist|dietitian|support worker|social worker|youth worker|community services|nanny|babysitter|baggage handler|valet|aged care|ndis|disability support|childcare|early childhood|teacher|educator|tutor|traffic control|labourer|laborer|carpenter|electrician|plumber|welder|mechanic|forklift|warehouse|picker|packer|driver|delivery|cleaner|cleaning|housekeep(?:er|ing)|chef|cook|kitchen|waiter|waitress|hospitality|bartender|security guard|security officer|construction|scaffold(?:er|ing)?|concreter|painter|landscap(?:er|ing)|gardener|solicitor|lawyer|paralegal|real estate|property manager)\b")
        .unwrap()
});
static NON_TECH_CLASSIFICATION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(Healthcare & Medical|Accounting|Trades & Services|Construction|Hospitality & Tourism|Manufacturing, Transport & Logistics|Community Services & Development|Legal|Real Estate & Property|Sport & Recreation|Farming, Animals & Conservation|Mining, Resources & Energy)$")
        .unwrap()
});
static TECH_ROLE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\bi\.t\.|\b(?:it|software|developer|engineer|devops|sre|site reliability|sysadmin|system(?:s)? admin|network|cloud|cyber|security analyst|soc|data (?:analyst|engineer|scientist|analytics)|machine learning|ml|ai|artificial intelligence|full[- ]?stack|front[- ]?end|back[- ]?end|web dev|mobile dev|android|ios|qa|quality assurance|tester|testing|automation|service desk|help ?desk|desktop support|application support|technical support|support analyst|support technician|database|dba|sql|linux|unix|infrastructure|platform|ict|technology|tech|computer|programmer|coding|digital|scrum|agile|product (?:manager|owner|analyst)|business analyst|erp|sap|salesforce|servicenow|sharepoint|power bi|tableau|ux|ui|firmware|embedded|robotics|hardware|telecommunications)\b")
        .unwrap()
});
static TECH_SUBC: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(developers|programmers|engineering - software|help desk|it support|networks|systems administration|security|testing|quality assurance|database|business/systems analysts|web development|cloud|devops|data warehousing|architects|telecommunications|information & communication technology)\b")
        .unwrap()
});

static SUPPORT_ROLE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(it support|service desk|help ?desk|desktop support|application support|technical support|support engineer|support analyst|support technician|systems engineer|system administrator|systems administrator|network|cloud support|software tester)\b")
        .unwrap()
});
static IT_SUPPORT_TRACK_EXCLUDE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(devops|sre|software engineer|software developer|systems engineer)\b").unwrap()
});
static GRAD_OR_JUNIOR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(graduate|grad\b|junior|intern|internship|trainee|entry[- ]level|associate|pathway)\b")
        .unwrap()
});
static CASUAL_OR_PT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(casual|part[- ]?time)\b").unwrap());
static ADMIN_AGY_TRIGGER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(council|alstom|intern|product)\b").unwrap());
static FRESH_SOURCE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)source:\s*(?:Workforce Australia|LinkedIn|SEEK Graduates)").unwrap());

static CLEAN_TIMING_SOURCE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^source:\s*[^;]+;\s*").unwrap());
static CLEAN_TIMING_WORKTYPE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:full[- ]?time|part[- ]?time|casual|internship|entry level|contract|temp)(?:\s*\([^)]+\))?\s*,?\s*")
        .unwrap()
});
static EXC_SALARY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^\$Exc$").unwrap());
static TYPO_102K: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\$(\d{5,6})\.0k\b").unwrap());

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogResult {
    pub generated_at: String,
    pub counts: CatalogCounts,
    pub jobs: Vec<CatalogJob>,
}

pub fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn days_between(date_a: &str, date_b: &str) -> Option<i64> {
    let a = NaiveDate::parse_from_str(date_a, "%Y-%m-%d").ok()?;
    let b = NaiveDate::parse_from_str(date_b, "%Y-%m-%d").ok()?;
    Some((b - a).num_days())
}

fn format_commas(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::with_capacity(s.len() + s.len() / 3);
    for (idx, ch) in s.chars().rev().enumerate() {
        if idx > 0 && idx % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    out.chars().rev().collect()
}

fn clean_salary_label(raw_sal: &str) -> String {
    if raw_sal.is_empty() {
        return String::new();
    }
    TYPO_102K
        .replace_all(raw_sal, |caps: &Captures| {
            let n = caps[1].parse::<u64>().unwrap_or(0);
            format!("${}", format_commas(n))
        })
        .to_string()
}

pub fn classify_and_score(entry: &JobInput, today_iso: Option<&str>, jd_info: Option<&JdIntel>) -> ScoredJob {
    classify_and_score_with_profile(entry, today_iso, jd_info, default_example_profile())
}

pub fn classify_and_score_with_profile(
    entry: &JobInput,
    today_iso: Option<&str>,
    jd_info: Option<&JdIntel>,
    profile: &CompiledProfile,
) -> ScoredJob {
    let effective_today = today_iso
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("2026-11-21");
    let role = entry.role.as_str();
    let company = entry.company.as_str();
    let work_type = entry
        .work_type
        .as_deref()
        .filter(|s| !s.is_empty())
        .unwrap_or("Not specified");
    let raw_meta = entry.raw_meta.as_deref().unwrap_or("");

    let cls = jd_info
        .and_then(|j| j.classification.as_deref())
        .unwrap_or("");
    let subc = jd_info
        .and_then(|j| j.subclassification.as_deref())
        .unwrap_or("");
    let sector = if RETAIL_PRIMARY.is_match(role) && !RETAIL_EXCLUDE.is_match(role) {
        Sector::Retail
    } else if ADMIN_PRIMARY.is_match(role) && !ADMIN_EXCLUDE.is_match(role) {
        Sector::OfficeAdmin
    } else if RETAIL_SALES_FALLBACK.is_match(role) {
        Sector::Retail
    } else if !NON_TECH_DOMAIN.is_match(role)
        && !(!cls.is_empty() && NON_TECH_CLASSIFICATION.is_match(cls))
        && (TECH_ROLE.is_match(role) || (!subc.is_empty() && TECH_SUBC.is_match(subc)))
    {
        Sector::Tech
    } else {
        Sector::Other
    };

    let loc = score_location_with_profile(entry.location.as_deref(), Some(role), jd_info, profile);
    let fit = score_fit_from_jd(entry, sector, jd_info);

    let mut rating = if fit.fit_score >= 3.8 {
        round1(0.55 * fit.fit_score + 0.45 * loc.loc_score)
    } else {
        let weighted = round1(0.75 * fit.fit_score + 0.25 * loc.loc_score);
        round1(fit.fit_score + 0.4).min(weighted)
    };
    if loc.loc_score <= 2.8 {
        rating = rating.min(round1(loc.loc_score + 0.5));
    }

    let is_support_role = SUPPORT_ROLE.is_match(role);
    let is_graduate_or_junior = GRAD_OR_JUNIOR.is_match(role);

    let resume_track = if matches!(sector, Sector::Retail | Sector::OfficeAdmin | Sector::Other) {
        ResumeTrack::RetailAndAdmin
    } else if is_support_role && !IT_SUPPORT_TRACK_EXCLUDE.is_match(role) {
        ResumeTrack::ItSupport
    } else {
        ResumeTrack::Tech
    };

    let cl_mode = if (sector == Sector::Tech && (!CASUAL_OR_PT.is_match(work_type) || is_graduate_or_junior))
        || (sector == Sector::OfficeAdmin && ADMIN_AGY_TRIGGER.is_match(&format!("{company} {role}")))
    {
        ClMode::Agy
    } else {
        ClMode::Quick
    };

    let closes = entry.closes.as_deref().unwrap_or("");
    let posted = entry.posted.as_deref().unwrap_or("");
    let mut timing = "Active listing".to_string();
    let mut urgent = false;
    if !closes.is_empty() {
        timing = format!("Closes {closes}");
        if let Some(days) = days_between(effective_today, closes)
            && (0..=9).contains(&days)
        {
            urgent = true;
        }
    } else if !posted.is_empty() {
        timing = format!("Posted {posted}");
    } else if !raw_meta.is_empty() {
        let s1 = CLEAN_TIMING_SOURCE.replace(raw_meta, "");
        let s2 = CLEAN_TIMING_WORKTYPE.replace(&s1, "");
        let trimmed = s2.trim();
        if !trimmed.is_empty() {
            timing = trimmed.to_string();
        }
    }

    let not_closed = !jd_info.and_then(|j| j.closed).unwrap_or(false);
    let fresh = not_closed
        && ((!posted.is_empty() && posted >= "2026-11-06")
            || (!closes.is_empty() && closes >= effective_today)
            || FRESH_SOURCE.is_match(raw_meta));

    let raw_sal = jd_info
        .and_then(|j| j.salary_label.as_deref())
        .filter(|s| !s.is_empty() && !EXC_SALARY.is_match(s))
        .unwrap_or("");
    let salary = clean_salary_label(raw_sal);

    let mut note_parts: Vec<String> = Vec::new();
    if !loc.transit_note.is_empty() {
        note_parts.push(loc.transit_note);
    }
    if !salary.is_empty() {
        note_parts.push(salary.clone());
    }
    if let Some(wa) = jd_info
        .and_then(|j| j.work_arrangement.as_deref())
        .filter(|s| !s.is_empty())
    {
        note_parts.push(wa.to_string());
    }
    if let Some(sum) = jd_info
        .and_then(|j| j.jd_summary.as_deref())
        .filter(|s| !s.is_empty())
    {
        note_parts.push(sum.to_string());
    } else if !fit.reason.is_empty() {
        note_parts.push(fit.reason);
    } else if let Some(teaser) = jd_info
        .and_then(|j| j.teaser.as_deref())
        .filter(|s| !s.is_empty())
    {
        let snippet: String = teaser.chars().take(140).collect();
        note_parts.push(snippet);
    } else {
        match sector {
            Sector::Retail => note_parts.push(profile.fit_notes.retail.clone()),
            Sector::OfficeAdmin => note_parts.push(profile.fit_notes.office_admin.clone()),
            Sector::Other => {
                note_parts.push("Outside target sectors (Tech / Office Admin / Retail)".to_string())
            }
            Sector::Tech if resume_track == ResumeTrack::ItSupport => {
                note_parts.push(profile.fit_notes.it_support.clone())
            }
            Sector::Tech => note_parts.push(profile.fit_notes.tech.clone()),
        }
    }

    if is_undisclosed_company(Some(company)) {
        note_parts.push("Undisclosed employer".to_string());
    }

    ScoredJob {
        sector,
        resolved_location: loc.resolved_location,
        hills: loc.hills,
        metro_cbd: loc.metro_cbd,
        loc_score: loc.loc_score,
        fit_score: fit.fit_score,
        licence_risk: fit.licence_risk,
        rating,
        salary,
        resume_track,
        cl_mode,
        timing,
        urgent,
        fresh,
        note: note_parts.join(" · "),
    }
}

fn lookup_jd_intel<'a>(entry: &JobInput, registry: Option<&'a JdIntelRegistry>) -> Option<&'a JdIntel> {
    let reg = registry?;
    if let Some(ref sid) = entry.seek_id
        && let Some(found) = reg.by_seek_id.get(sid)
    {
        return Some(found);
    }
    if let Some(wid) = extract_wfa_id(Some(&entry.url))
        && let Some(found) = reg.by_wfa_id.get(&wid)
    {
        return Some(found);
    }
    if let Some(lid) = extract_li_id(Some(&entry.url))
        && let Some(found) = reg.by_li_id.get(&lid)
    {
        return Some(found);
    }
    None
}

fn match_tracker<'a>(raw: &JobInput, tracker: &'a TrackerIndex) -> Option<&'a TrackerMatch> {
    if let Some(m) = tracker.by_url.get(&strip_trailing_slash(Some(&raw.url))) {
        return Some(m);
    }
    if let Some(m) = tracker.by_url.get(&strip_query_and_trailing_slash(Some(&raw.url))) {
        return Some(m);
    }
    if let Some(ref sid) = raw.seek_id
        && let Some(m) = tracker.by_seek_id.get(sid)
    {
        return Some(m);
    }
    if let Some(wid) = extract_wfa_id(Some(&raw.url))
        && let Some(m) = tracker.by_wfa_id.get(&wid)
    {
        return Some(m);
    }
    tracker
        .by_company_role
        .get(&norm_key(Some(&raw.company), Some(&raw.role)))
}

pub fn compare_catalog_jobs(a: &CatalogJob, b: &CatalogJob) -> Ordering {
    if b.rating != a.rating {
        return b.rating.total_cmp(&a.rating);
    }
    if b.fit_score != a.fit_score {
        return b.fit_score.total_cmp(&a.fit_score);
    }
    if b.loc_score != a.loc_score {
        return b.loc_score.total_cmp(&a.loc_score);
    }
    if a.urgent != b.urgent {
        return if a.urgent { Ordering::Less } else { Ordering::Greater };
    }
    let ac = if a.closes.is_empty() {
        "9999-12-31"
    } else {
        a.closes.as_str()
    };
    let bc = if b.closes.is_empty() {
        "9999-12-31"
    } else {
        b.closes.as_str()
    };
    if ac != bc {
        return ac.cmp(bc);
    }
    b.posted.cmp(&a.posted)
}

pub fn build_jobs_catalog_from_markdown(
    pipeline_md: &str,
    tracker_md: &str,
    today_iso: Option<&str>,
    registry: Option<&JdIntelRegistry>,
) -> CatalogResult {
    build_jobs_catalog_from_markdown_with_profile(
        pipeline_md,
        tracker_md,
        today_iso,
        registry,
        default_example_profile(),
    )
}

pub fn build_jobs_catalog_from_markdown_with_profile(
    pipeline_md: &str,
    tracker_md: &str,
    today_iso: Option<&str>,
    registry: Option<&JdIntelRegistry>,
    profile: &CompiledProfile,
) -> CatalogResult {
    let entries = parse_pipeline_text(pipeline_md);
    let tracker = parse_tracker_text(tracker_md);
    build_jobs_catalog_with_profile(&entries, Some(&tracker), today_iso, registry, profile)
}

pub fn build_jobs_catalog(
    raw_entries: &[JobInput],
    tracker: Option<&TrackerIndex>,
    today_iso: Option<&str>,
    registry: Option<&JdIntelRegistry>,
) -> CatalogResult {
    build_jobs_catalog_with_profile(
        raw_entries,
        tracker,
        today_iso,
        registry,
        default_example_profile(),
    )
}

pub fn build_jobs_catalog_with_profile(
    raw_entries: &[JobInput],
    tracker: Option<&TrackerIndex>,
    today_iso: Option<&str>,
    registry: Option<&JdIntelRegistry>,
    profile: &CompiledProfile,
) -> CatalogResult {
    let empty_tracker = TrackerIndex::default();
    let effective_tracker = tracker.unwrap_or(&empty_tracker);

    let mut by_seek: HashMap<String, usize> = HashMap::new();
    let mut by_title: HashMap<String, usize> = HashMap::new();
    let mut merged: Vec<CatalogJob> = Vec::new();

    for raw in raw_entries {
        let jd_info = lookup_jd_intel(raw, registry);
        let scored = classify_and_score_with_profile(raw, today_iso, jd_info, profile);
        let portal = raw
            .portal
            .clone()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Other".to_string());
        let label = raw
            .link_label
            .clone()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| portal.clone());
        let link_obj = JobLink {
            label,
            portal: portal.clone(),
            url: raw.url.clone(),
        };

        let existing_idx = if let Some(ref sid) = raw.seek_id
            && let Some(&idx) = by_seek.get(sid)
        {
            Some(idx)
        } else if !is_undisclosed_company(Some(&raw.company)) {
            let ck = norm_key(Some(&raw.company), Some(&raw.role));
            by_title.get(&ck).copied()
        } else {
            None
        };

        if let Some(idx) = existing_idx {
            let existing = &mut merged[idx];
            if !existing.links.iter().any(|l| l.url == link_obj.url) {
                existing.links.push(link_obj);
            }
            if existing.closes.is_empty()
                && let Some(ref rc) = raw.closes
                && !rc.is_empty()
            {
                existing.closes = rc.clone();
                existing.timing = scored.timing;
                existing.urgent = scored.urgent;
            }
            existing.fresh = existing.fresh || scored.fresh;
            continue;
        }

        let tr = match_tracker(raw, effective_tracker);
        let id = make_job_id(
            raw.seek_id.as_deref(),
            Some(&portal),
            &raw.url,
            &raw.company,
            &raw.role,
        );
        let idx = merged.len();
        let rec = CatalogJob {
            id,
            sector: scored.sector,
            company: raw.company.clone(),
            role: raw.role.clone(),
            location: scored.resolved_location,
            hills: scored.hills,
            metro_cbd: scored.metro_cbd,
            work_type: raw
                .work_type
                .clone()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Not specified".to_string()),
            salary: scored.salary,
            timing: scored.timing,
            posted: raw.posted.clone().unwrap_or_default(),
            closes: raw.closes.clone().unwrap_or_default(),
            urgent: scored.urgent,
            fresh: scored.fresh,
            loc_score: scored.loc_score,
            fit_score: scored.fit_score,
            licence_risk: scored.licence_risk,
            rating: scored.rating,
            resume_track: scored.resume_track,
            cl_mode: scored.cl_mode,
            note: scored.note,
            triage_status: raw.triage_status.unwrap_or(TriageStatus::Todo),
            tracker_num: tr.map(|t| t.num),
            tracker_status: tr.map(|t| t.status.clone()),
            links: vec![link_obj],
        };

        if let Some(ref sid) = raw.seek_id {
            by_seek.insert(sid.clone(), idx);
        }
        if !is_undisclosed_company(Some(&raw.company)) {
            by_title.insert(norm_key(Some(&raw.company), Some(&raw.role)), idx);
        }
        merged.push(rec);
    }

    merged.sort_by(compare_catalog_jobs);

    let mut counts = CatalogCounts {
        total: merged.len(),
        ..Default::default()
    };
    for job in &merged {
        if job.fresh {
            counts.fresh += 1;
        }
        match job.sector {
            Sector::Tech => counts.tech += 1,
            Sector::OfficeAdmin => counts.office_admin += 1,
            Sector::Retail => counts.retail += 1,
            Sector::Other => counts.other += 1,
        }
        if job.hills {
            counts.hills += 1;
        }
        if job.metro_cbd {
            counts.metro_cbd += 1;
        }
        if job.urgent {
            counts.urgent += 1;
        }
    }

    CatalogResult {
        generated_at: Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        counts,
        jobs: merged,
    }
}
