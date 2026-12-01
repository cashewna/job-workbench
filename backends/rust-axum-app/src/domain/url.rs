use crate::domain::types::NormalizedUrl;
use regex::Regex;
use sha1::{Digest, Sha1};
use std::sync::LazyLock;
use url::Url;

static SEEK_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^https?://(?:sg\.jobstreet\.com|www\.seek\.com\.au|au\.seek\.com)/job/(\d+)").unwrap()
});
static WFA_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)workforceaustralia\.gov\.au/individuals/jobs/details/(\d+)").unwrap());
static LI_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)linkedin\.com/jobs/view/(?:[^/?#]*-)?(\d+)").unwrap());
static LI_HOST_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)linkedin\.com").unwrap());
static WFA_HOST_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)workforceaustralia\.gov\.au").unwrap());
static GH_HOST_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)greenhouse\.io").unwrap());
static BRACKETS_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[[^\]]+\]").unwrap());
static NON_ALNUM_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^a-z0-9]+").unwrap());
static UNDISCLOSED_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)undisclosed|private advertiser").unwrap());
static QUERY_FRAG_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[?#].*$").unwrap());

pub fn validate_http_url(raw_url: &str) -> Result<Url, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err("Job URL is required.".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|_| format!("Invalid URL: {trimmed}"))?;
    let scheme = parsed.scheme();
    if (scheme != "http" && scheme != "https") || parsed.host_str().is_none_or(|h| h.is_empty()) {
        return Err(format!("URL must use http or https: {trimmed}"));
    }
    Ok(parsed)
}

pub fn normalize_seek_url(raw_url: &str) -> NormalizedUrl {
    let cleaned = raw_url.trim();
    if let Some(caps) = SEEK_RE.captures(cleaned) {
        let seek_id = caps[1].to_string();
        let label = if cleaned.contains("au.seek.com") {
            "SEEK Grads".to_string()
        } else {
            "SEEK".to_string()
        };
        return NormalizedUrl {
            url: format!("https://www.seek.com.au/job/{seek_id}"),
            portal: "SEEK".to_string(),
            label,
            seek_id: Some(seek_id),
        };
    }
    if WFA_HOST_RE.is_match(cleaned) {
        return NormalizedUrl {
            url: cleaned.to_string(),
            portal: "Workforce AU".to_string(),
            label: "Workforce AU".to_string(),
            seek_id: None,
        };
    }
    if LI_HOST_RE.is_match(cleaned) {
        return NormalizedUrl {
            url: cleaned.to_string(),
            portal: "LinkedIn".to_string(),
            label: "LinkedIn".to_string(),
            seek_id: None,
        };
    }
    if GH_HOST_RE.is_match(cleaned) {
        return NormalizedUrl {
            url: cleaned.to_string(),
            portal: "ATS".to_string(),
            label: "Greenhouse".to_string(),
            seek_id: None,
        };
    }
    NormalizedUrl {
        url: cleaned.to_string(),
        portal: "Other".to_string(),
        label: "Portal".to_string(),
        seek_id: None,
    }
}

pub fn extract_wfa_id(url: Option<&str>) -> Option<String> {
    let u = url?;
    WFA_RE.captures(u).map(|c| c[1].to_string())
}

pub fn extract_li_id(url: Option<&str>) -> Option<String> {
    let u = url?;
    LI_RE.captures(u).map(|c| c[1].to_string())
}

pub fn make_job_id(
    seek_id: Option<&str>,
    portal: Option<&str>,
    url: &str,
    company: &str,
    role: &str,
) -> String {
    if let Some(sid) = seek_id.filter(|s| !s.is_empty()) {
        return format!("seek-{sid}");
    }
    if let Some(wid) = extract_wfa_id(Some(url)) {
        return format!("wfa-{wid}");
    }
    if let Some(lid) = extract_li_id(Some(url)) {
        return format!("li-{lid}");
    }
    let lower_portal = portal.unwrap_or("job").to_lowercase();
    let slug_raw = NON_ALNUM_RE.replace_all(&lower_portal, "");
    let portal_slug = if slug_raw.is_empty() {
        "job"
    } else {
        slug_raw.as_ref()
    };
    let key_input = if url.is_empty() {
        format!("{company}::{role}")
    } else {
        url.to_string()
    };
    let mut hasher = Sha1::new();
    hasher.update(key_input.as_bytes());
    let digest = hex::encode(hasher.finalize());
    format!("{portal_slug}-{}", &digest[..12])
}

pub fn norm_key(company: Option<&str>, role: Option<&str>) -> String {
    let c_lower = company.unwrap_or("").to_lowercase();
    let c = NON_ALNUM_RE.replace_all(&c_lower, " ").trim().to_string();
    let r_lower = role.unwrap_or("").to_lowercase();
    let r_no_br = BRACKETS_RE.replace_all(&r_lower, "");
    let r = NON_ALNUM_RE.replace_all(&r_no_br, " ").trim().to_string();
    format!("{c}::{r}")
}

pub fn is_undisclosed_company(company: Option<&str>) -> bool {
    company.is_some_and(|c| !c.is_empty() && UNDISCLOSED_RE.is_match(c))
}

pub fn strip_trailing_slash(url: Option<&str>) -> String {
    url.unwrap_or("").trim_end_matches('/').to_string()
}

pub fn strip_query_and_trailing_slash(url: Option<&str>) -> String {
    let raw = url.unwrap_or("");
    let no_q = QUERY_FRAG_RE.replace(raw, "");
    no_q.trim_end_matches('/').to_string()
}
