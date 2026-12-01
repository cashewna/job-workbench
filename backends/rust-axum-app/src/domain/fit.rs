use crate::domain::comp_band::parse_comp_band;
use crate::domain::types::{CompBandKind, FitScore, JdIntel, JobInput, Sector};
use regex::Regex;
use std::sync::LazyLock;

static LICENCE_DEALBREAKER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:driver['’]?s?\s+licen[cs]e|valid\s+licen[cs]e|current\s+licen[cs]e|own\s+(?:car|vehicle)|mobile\s+computer\s+repair|home\s+it\s+support)\b")
        .unwrap()
});
static BROTHEL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bbrothel\b").unwrap());
static NON_ENGLISH: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(?:arabic|mandarin|cantonese)\b").unwrap());
static PHD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bphd\b").unwrap());
static PROPRIETARY_TECH: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:ichris|chris21|iwf21|sap\b|s/4hana|dynamics 365|d365|ab initio|outsystems|jobpac|payapps|servicenow|citrix|best practice knowledge|fpga|quantitative research)\b")
        .unwrap()
});
static MASTERS_INDUSTRY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\bmasters\s*\+\s*industry experience").unwrap());

static SUPPORT_ROLE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(it support|service desk|help ?desk|desktop support|application support|technical support|support engineer|support analyst|support technician|systems engineer|system administrator|systems administrator|network|it business support|cloud support|software tester)\b")
        .unwrap()
});
static GRAD_OR_JUNIOR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(graduate|grad\b|junior|intern|internship|trainee|entry[- ]level|associate|pathway|graduates? encouraged|open to graduates|work experience is not essential|no experience required|kick[- ]?start your (?:it|career|software)|first[- ]line it support|level 1 support analyst|technical support rotation)\b")
        .unwrap()
});
static RESCUED_ENTRY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(graduates? encouraged|open to graduates|work experience is not essential|no experience required|kick[- ]?start your (?:it|career|software)|first[- ]line it support|level 1 support analyst|technical support rotation|trainee(?:ship)?)\b")
        .unwrap()
});

static NON_TECH_SUBC: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:Event Management|Account & Relationship Management|Sales Representatives/Consultants|Product Management & Development)$")
        .unwrap()
});
static NON_TECH_GRAD_ROLE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(business development graduate|mainfreight graduate|national events intern|revenue product operations|insurance product|client partner intern)\b")
        .unwrap()
});
static GIG_BUILD_IT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\bbuild your own it business\b").unwrap());
static GIG_QA_RATER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\bquality assurance rater\b").unwrap());
static GIG_HOURLY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\$23\s*per\s*hour").unwrap());

static SENIOR_ROLE_TITLE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(senior|lead|principal|staff|architect|manager|head of|mid[- ]level|iii\b|ii\b|level 3|level 2-3|l2/l3|l2/3)\b")
        .unwrap()
});
static SENIOR_JD_BODY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(senior (?:engineer|developer|consultant|analyst|sysadmin|system|support)|lead (?:a high|engineer|developer|tester|analyst)|principal engineer|staff engineer|mid[- ]level|level 3 support|level 2-3 support|l2/l3|3\+\s*(?:years|yrs)|4\+\s*(?:years|yrs)|5\+\s*(?:years|yrs)|5-7\s*(?:years|yrs)|2-4\s*(?:years|yrs))\b")
        .unwrap()
});
static COMMERCIAL_EXP: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(1-3\+?\s*(?:years|yrs)|1-2\s*(?:years|yrs)|2-3\s*(?:years|yrs)|2\+\s*(?:years|yrs)|experienced (?:devops|software|dental|and capable))\b")
        .unwrap()
});

static RETAIL_POS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)electronics|tech|optus|jaycar|casual|part[- ]?time|team member|sales assistant|sales associate")
        .unwrap()
});
static RETAIL_LUXURY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)luxury|rolex|hermes|dior|montblanc|rebecca vallance|et al|experienced fashion|timepieces")
        .unwrap()
});
static RETAIL_MANAGER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(?:store|assistant|floor) manager\b").unwrap());

static ADMIN_POS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)junior|data entry|business support|project admin|coordinator|receptionist|client support|administration officer")
        .unwrap()
});
static ADMIN_MED: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)medical|dental|hospital|ivf|veterinary|vet\b|hair|spa").unwrap());
static ADMIN_SPEC: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\bprocurement\b|\bsales support & logistics\b|\bhr administrator\b|\bfinance administration\b")
        .unwrap()
});

static TECH_OVERLAP: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(devops|sre|site reliability|systems? (?:engineer|administrator)|rust|java|typescript|node|postgres|linux|kubernetes|k8s|docker|argo|terraform|ci/cd)\b")
        .unwrap()
});
static DOTNET_CSHARP_OR_OTHER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:\bc#|\b(?:blazor|azure devops|shopify plus|sccm|intune)\b)").unwrap()
});
static DOTNET_WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\.net\b").unwrap());
static JAVA_RUST_LINUX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(java|rust|linux)\b").unwrap());
static CASUAL_PART_TIME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(casual|part[- ]?time)\b").unwrap());

static ROSTER_24_7: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b24/7 rotating roster|overnight shifts\b").unwrap());
static SCHEDULE_5_DAYS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b10am-6:30pm\b|\b5 days per week in the office\b").unwrap());
static GOV_CLERK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bclerk grade 5/6\b").unwrap());
static JUNIOR_WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bjunior\b").unwrap());

static FIELD_TRAVEL_RISK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:field\s+(?:support|technician|engineer)|on-?site\s+(?:it\s+)?support\s+(?:to|across)\s+(?:school\s+|our\s+secure\s+)?(?:clients?|client\s+environments?|customer\s+environments?)|diverse\s+customer\s+environments\s+every\s+day|client\s+sites?\s+in\s+greater\s+sydney|travel\s+to\s+other\s+(?:metropolitan\s+sydney\s+)?offices|regional\s+travel)\b")
        .unwrap()
});

fn matches_dotnet_mismatch(text: &str) -> bool {
    if DOTNET_CSHARP_OR_OTHER.is_match(text) {
        return true;
    }
    let bytes = text.as_bytes();
    for m in DOTNET_WORD.find_iter(text) {
        if m.start() == 0 || !bytes[m.start() - 1].is_ascii_alphanumeric() {
            return true;
        }
    }
    false
}

fn clamp_score(val: f64) -> f64 {
    let rounded = (val * 10.0).round() / 10.0;
    rounded.clamp(1.2, 5.0)
}

pub fn score_fit_from_jd(entry: &JobInput, sector: Sector, jd_info: Option<&JdIntel>) -> FitScore {
    let mut jd_parts: Vec<String> = Vec::new();
    let mut comp_parts: Vec<String> = Vec::new();
    if let Some(info) = jd_info {
        if let Some(ref v) = info.teaser && !v.is_empty() {
            jd_parts.push(v.clone());
        }
        if let Some(ref bullets) = info.bullet_points {
            let mut non_empty = Vec::new();
            for b in bullets {
                if !b.is_empty() {
                    jd_parts.push(b.clone());
                    non_empty.push(b.clone());
                }
            }
            if let Some(ref sal) = info.salary_label && !sal.is_empty() {
                comp_parts.push(sal.clone());
            }
            if let Some(ref v) = info.teaser && !v.is_empty() {
                comp_parts.push(v.clone());
            }
            if !bullets.is_empty() {
                comp_parts.push(bullets.join(" "));
            }
        } else {
            if let Some(ref sal) = info.salary_label && !sal.is_empty() {
                comp_parts.push(sal.clone());
            }
            if let Some(ref v) = info.teaser && !v.is_empty() {
                comp_parts.push(v.clone());
            }
        }
        if let Some(ref v) = info.jd_summary && !v.is_empty() {
            jd_parts.push(v.clone());
        }
        if let Some(ref criteria) = info.criteria {
            for c in criteria {
                if !c.is_empty() {
                    jd_parts.push(c.clone());
                }
            }
        }
    }

    let jd_text = jd_parts.join(" ");
    let role = entry.role.as_str();
    let full_text = format!("{role} {jd_text}");
    let comp_text = comp_parts.join(" ");
    let subc = jd_info
        .and_then(|j| j.subclassification.as_deref())
        .unwrap_or("");

    if let Some(ov_fit) = jd_info.and_then(|j| j.fit_score) {
        return FitScore {
            fit_score: clamp_score(ov_fit),
            reason: jd_info
                .and_then(|j| j.jd_summary.clone())
                .unwrap_or_default(),
            licence_risk: jd_info.and_then(|j| j.licence_risk).unwrap_or(false),
        };
    }

    if jd_info.and_then(|j| j.closed).unwrap_or(false) {
        return FitScore {
            fit_score: 1.5,
            reason: "Listing closed / expired".to_string(),
            licence_risk: jd_info.and_then(|j| j.licence_risk).unwrap_or(false),
        };
    }
    if LICENCE_DEALBREAKER.is_match(&full_text) {
        return FitScore {
            fit_score: 1.4,
            reason: "Requires driver's licence / own vehicle or mobile home visits".to_string(),
            licence_risk: true,
        };
    }
    if BROTHEL.is_match(&jd_text) {
        return FitScore {
            fit_score: 1.2,
            reason: "Outside target workplaces (adult venue)".to_string(),
            licence_risk: false,
        };
    }
    if NON_ENGLISH.is_match(&full_text) {
        return FitScore {
            fit_score: 1.6,
            reason: "Requires fluent non-English language not in cv.md".to_string(),
            licence_risk: false,
        };
    }
    if PHD.is_match(&full_text) {
        return FitScore {
            fit_score: 1.8,
            reason: "PhD-level research internship".to_string(),
            licence_risk: false,
        };
    }
    if PROPRIETARY_TECH.is_match(&full_text) {
        return FitScore {
            fit_score: 2.0,
            reason: "Specialist enterprise/proprietary platform not in cv.md".to_string(),
            licence_risk: false,
        };
    }
    if MASTERS_INDUSTRY.is_match(&full_text) {
        return FitScore {
            fit_score: 2.2,
            reason: "Requires Masters + asset-finance industry experience".to_string(),
            licence_risk: false,
        };
    }

    let comp = parse_comp_band(Some(&comp_text));
    let is_support_role = SUPPORT_ROLE.is_match(role);
    let is_graduate_or_junior = GRAD_OR_JUNIOR.is_match(&full_text);
    let is_explicitly_rescued_entry = RESCUED_ENTRY.is_match(&full_text);

    if matches!(sector, Sector::Tech | Sector::Other)
        && (NON_TECH_SUBC.is_match(subc) || NON_TECH_GRAD_ROLE.is_match(role))
    {
        return FitScore {
            fit_score: 2.5,
            reason: "Non-software/support graduate or sales/events stream".to_string(),
            licence_risk: false,
        };
    }
    if GIG_BUILD_IT.is_match(&jd_text) || GIG_QA_RATER.is_match(role) || GIG_HOURLY.is_match(&comp_text) {
        return FitScore {
            fit_score: 2.4,
            reason: "Piecework / independent contractor gig rather than salaried/support career path".to_string(),
            licence_risk: false,
        };
    }

    let is_senior_role_title = SENIOR_ROLE_TITLE.is_match(role);
    let is_senior_jd_body = SENIOR_JD_BODY.is_match(&jd_text);
    let is_senior_jd = !is_explicitly_rescued_entry && (is_senior_role_title || is_senior_jd_body);
    let is_commercial_exp_jd =
        !is_explicitly_rescued_entry && sector != Sector::Retail && COMMERCIAL_EXP.is_match(&full_text);

    let mut fit_score: f64;
    let mut reason = String::new();

    match sector {
        Sector::Retail => {
            fit_score = 4.7;
            if RETAIL_POS.is_match(&full_text) {
                fit_score += 0.2;
            }
            if RETAIL_LUXURY.is_match(&full_text) {
                fit_score -= 0.6;
            }
            if RETAIL_MANAGER.is_match(role) {
                fit_score -= 0.7;
            }
        }
        Sector::OfficeAdmin => {
            fit_score = 4.2;
            if ADMIN_POS.is_match(&full_text) {
                fit_score += 0.2;
            }
            if ADMIN_MED.is_match(&full_text) {
                fit_score -= 0.4;
            }
            if ADMIN_SPEC.is_match(role) {
                fit_score -= 0.5;
            }
        }
        Sector::Other => {
            fit_score = 2.2;
            reason = "Outside target sectors (Tech / Office Admin / Retail)".to_string();
        }
        Sector::Tech => {
            if is_explicitly_rescued_entry {
                fit_score = 4.7;
                reason = "JD explicitly welcomes graduates / entry-level applicants".to_string();
            } else if is_graduate_or_junior {
                fit_score = 4.6;
            } else if is_support_role {
                fit_score = 4.4;
            } else {
                fit_score = 3.8;
            }

            if TECH_OVERLAP.is_match(&full_text) {
                fit_score += 0.2;
            }
            if matches_dotnet_mismatch(&full_text) {
                fit_score -= if JAVA_RUST_LINUX.is_match(&full_text) { 0.2 } else { 0.4 };
            }
            if CASUAL_PART_TIME.is_match(entry.work_type.as_deref().unwrap_or("")) {
                fit_score += 0.1;
            }
        }
    }

    if sector != Sector::Retail && is_senior_jd {
        fit_score = (fit_score - 0.8).min(2.5);
    } else if is_commercial_exp_jd {
        fit_score = (fit_score - 0.6).min(3.0);
    }

    if ROSTER_24_7.is_match(&full_text) {
        fit_score -= 0.4;
    }
    if SCHEDULE_5_DAYS.is_match(&full_text) && sector == Sector::Tech {
        fit_score -= 0.2;
    }

    let is_explicit_gov_junior = GOV_CLERK.is_match(&full_text) && JUNIOR_WORD.is_match(role);
    match comp.band {
        CompBandKind::Senior if !is_graduate_or_junior => {
            fit_score = fit_score.min(2.2);
            reason = format!("Senior/specialist pay band ({})", comp.detail);
        }
        CompBandKind::Mid if !is_explicit_gov_junior && !is_graduate_or_junior => {
            fit_score = fit_score.min(2.6);
            reason = format!("Mid/senior pay band ({})", comp.detail);
        }
        CompBandKind::Mid if !is_explicit_gov_junior && is_graduate_or_junior => {
            fit_score = fit_score.min(2.8);
            reason = format!("Pay band ({}) implies commercial experience", comp.detail);
        }
        _ => {}
    }

    let mut licence_risk = false;
    if FIELD_TRAVEL_RISK.is_match(&full_text) {
        licence_risk = true;
        fit_score = (fit_score - 1.2).min(2.8);
        if reason.is_empty() {
            reason = "Multi-site / field travel: verify driver's licence requirement".to_string();
        }
    }

    FitScore {
        fit_score: clamp_score(fit_score),
        reason,
        licence_risk,
    }
}
