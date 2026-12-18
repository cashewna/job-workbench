use crate::db::{PruneCandidate, WorkbenchRepository};
use regex::Regex;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::{Arc, LazyLock};
use std::time::Duration;
use tokio::sync::Semaphore;

const DEFAULT_SEEK_HTML_BASE: &str = "https://au.seek.com/job";
const DEFAULT_WFA_API_BASE: &str = "https://www.workforceaustralia.gov.au/api/v1/global/vacancies";
const BROWSER_USER_AGENT: &str = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

static ISO_DATE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\d{4}-\d{2}-\d{2}$").unwrap());

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PruneVerdict {
    Active,
    Closed(String),
    Skipped(String),
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PruneRequest {
    #[serde(default)]
    pub dry_run: bool,
    pub limit: Option<usize>,
    pub concurrency: Option<usize>,
    #[serde(default)]
    pub skip_saved: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrunedJobItem {
    pub id: String,
    pub portal: String,
    pub company: String,
    pub role: String,
    pub canonical_url: String,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PruneResponse {
    pub dry_run: bool,
    pub checked: usize,
    pub closed: usize,
    pub still_active: usize,
    pub skipped: usize,
    pub errors: usize,
    pub closed_jobs: Vec<PrunedJobItem>,
}

pub fn is_past_closes_date(closes_date: &str, today_iso: &str) -> bool {
    let trimmed = closes_date.trim();
    if !ISO_DATE_RE.is_match(trimmed) || !ISO_DATE_RE.is_match(today_iso) {
        return false;
    }
    trimmed < today_iso
}

pub fn classify_seek_response(status: u16, body: &str) -> PruneVerdict {
    match status {
        404 => return PruneVerdict::Closed("http_404".to_string()),
        410 => return PruneVerdict::Closed("http_410".to_string()),
        403 | 429 | 500..=599 => return PruneVerdict::Skipped(format!("http_{status}")),
        200..=299 => {}
        other => return PruneVerdict::Skipped(format!("http_{other}")),
    }

    if body.contains("Attention Required! | Cloudflare") {
        return PruneVerdict::Skipped("cloudflare_challenge".to_string());
    }
    let lower = body.to_ascii_lowercase();
    if body.contains(r#""isExpired":true"#)
        || body.contains(r#""status":"Expired""#)
        || lower.contains("this job is no longer advertised")
    {
        return PruneVerdict::Closed("seek_expired".to_string());
    }
    if body.contains(r#""isExpired":false"#) || body.contains(r#""status":"Active""#) {
        return PruneVerdict::Active;
    }
    PruneVerdict::Skipped("seek_unknown".to_string())
}

pub fn classify_wfa_response(status: u16, body: &str, today_iso: &str) -> PruneVerdict {
    match status {
        404 => return PruneVerdict::Closed("http_404".to_string()),
        410 => return PruneVerdict::Closed("http_410".to_string()),
        403 | 429 | 500..=599 => return PruneVerdict::Skipped(format!("http_{status}")),
        200..=299 => {}
        other => return PruneVerdict::Skipped(format!("http_{other}")),
    }

    let Ok(val) = serde_json::from_str::<Value>(body) else {
        return PruneVerdict::Skipped("wfa_invalid_json".to_string());
    };

    if let Some(closed_raw) = val.get("closedDate").and_then(|v| v.as_str()) {
        let prefix = closed_raw.get(..10).unwrap_or("");
        if is_past_closes_date(prefix, today_iso) {
            return PruneVerdict::Closed("wfa_closed".to_string());
        }
    }

    if let Some(st) = val.get("status").and_then(|v| v.as_str()) {
        let lower = st.trim().to_ascii_lowercase();
        if lower == "closed" || lower == "expired" {
            return PruneVerdict::Closed("wfa_closed".to_string());
        }
    }

    PruneVerdict::Active
}

pub fn classify_generic_response(status: u16, body: &str) -> PruneVerdict {
    match status {
        404 => return PruneVerdict::Closed("http_404".to_string()),
        410 => return PruneVerdict::Closed("http_410".to_string()),
        403 | 429 | 500..=599 => return PruneVerdict::Skipped(format!("http_{status}")),
        200..=299 => {}
        other => return PruneVerdict::Skipped(format!("http_{other}")),
    }

    let lower = body.to_ascii_lowercase();
    const GONE_MARKERS: [&str; 6] = [
        "this job is no longer available",
        "the job you are looking for is no longer open",
        "posting has been closed",
        "no longer accepting applications",
        "job has expired",
        "position has been filled",
    ];
    for marker in GONE_MARKERS {
        if lower.contains(marker) {
            return PruneVerdict::Closed("page_closed".to_string());
        }
    }
    PruneVerdict::Active
}

fn seek_check_url(candidate: &PruneCandidate, seek_html_base: &str) -> String {
    if let Some(ext) = candidate
        .external_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        format!("{}/{}", seek_html_base.trim_end_matches('/'), ext)
    } else {
        candidate.canonical_url.clone()
    }
}

fn wfa_check_url(candidate: &PruneCandidate, wfa_api_base: &str) -> String {
    if let Some(ext) = candidate
        .external_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        format!("{}/{}", wfa_api_base.trim_end_matches('/'), ext)
    } else {
        candidate.canonical_url.clone()
    }
}

async fn check_candidate(
    client: &Client,
    candidate: &PruneCandidate,
    today_iso: &str,
    seek_html_base: &str,
    wfa_api_base: &str,
) -> Result<PruneVerdict, String> {
    if is_past_closes_date(&candidate.closes_date, today_iso) {
        return Ok(PruneVerdict::Closed("closes_date_past".to_string()));
    }

    let is_seek = candidate.portal.eq_ignore_ascii_case("SEEK");
    let is_wfa = candidate.portal.eq_ignore_ascii_case("Workforce AU");

    let target_url = if is_seek {
        seek_check_url(candidate, seek_html_base)
    } else if is_wfa {
        wfa_check_url(candidate, wfa_api_base)
    } else {
        candidate.canonical_url.clone()
    };

    let res = client
        .get(&target_url)
        .header(reqwest::header::USER_AGENT, BROWSER_USER_AGENT)
        .timeout(Duration::from_secs(12))
        .send()
        .await
        .map_err(|e| format!("Request failed for {target_url}: {e}"))?;

    let status = res.status().as_u16();
    let body = res.text().await.unwrap_or_default();

    let verdict = if is_seek {
        classify_seek_response(status, &body)
    } else if is_wfa {
        classify_wfa_response(status, &body, today_iso)
    } else {
        classify_generic_response(status, &body)
    };

    Ok(verdict)
}

pub async fn prune_stale_jobs(
    repo: Arc<WorkbenchRepository>,
    http: Client,
    today_iso: String,
    req: PruneRequest,
) -> Result<PruneResponse, String> {
    let repo_list = repo.clone();
    let mut candidates = tokio::task::spawn_blocking(move || repo_list.list_open_jobs_for_prune())
        .await
        .map_err(|e| format!("List prune candidates join error: {e}"))??;

    if req.skip_saved {
        candidates.retain(|c| !c.triage_status.eq_ignore_ascii_case("Saved"));
    }
    if let Some(limit) = req.limit {
        candidates.truncate(limit);
    }

    let concurrency = req.concurrency.unwrap_or(4).clamp(1, 12);
    let seek_html_base = std::env::var("WORKBENCH_PRUNE_SEEK_HTML_BASE")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_SEEK_HTML_BASE.to_string());
    let wfa_api_base = std::env::var("WORKBENCH_PRUNE_WFA_API_BASE")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_WFA_API_BASE.to_string());

    let sem = Arc::new(Semaphore::new(concurrency));
    let mut handles = Vec::with_capacity(candidates.len());

    for candidate in candidates {
        let permit = sem
            .clone()
            .acquire_owned()
            .await
            .map_err(|e| format!("Semaphore closed: {e}"))?;
        let client = http.clone();
        let today = today_iso.clone();
        let seek_base = seek_html_base.clone();
        let wfa_base = wfa_api_base.clone();
        handles.push(tokio::spawn(async move {
            let _permit = permit;
            let outcome =
                check_candidate(&client, &candidate, &today, &seek_base, &wfa_base).await;
            (candidate, outcome)
        }));
    }

    let mut checked = 0_usize;
    let mut still_active = 0_usize;
    let mut skipped = 0_usize;
    let mut errors = 0_usize;
    let mut to_close: Vec<(PruneCandidate, String)> = Vec::new();

    for handle in handles {
        let (candidate, outcome) = handle
            .await
            .map_err(|e| format!("Prune task join error: {e}"))?;
        checked += 1;
        match outcome {
            Ok(PruneVerdict::Active) => still_active += 1,
            Ok(PruneVerdict::Skipped(_)) => skipped += 1,
            Ok(PruneVerdict::Closed(reason)) => to_close.push((candidate, reason)),
            Err(_) => errors += 1,
        }
    }

    let mut closed_jobs = Vec::with_capacity(to_close.len());
    if !req.dry_run && !to_close.is_empty() {
        let ids: Vec<String> = to_close.iter().map(|(c, _)| c.id.clone()).collect();
        let repo_close = repo.clone();
        tokio::task::spawn_blocking(move || -> Result<(), String> {
            for id in ids {
                repo_close.mark_job_closed(&id)?;
            }
            Ok(())
        })
        .await
        .map_err(|e| format!("Mark closed join error: {e}"))??;
    }

    for (c, reason) in to_close {
        closed_jobs.push(PrunedJobItem {
            id: c.id,
            portal: c.portal,
            company: c.company,
            role: c.role,
            canonical_url: c.canonical_url,
            reason,
        });
    }

    Ok(PruneResponse {
        dry_run: req.dry_run,
        checked,
        closed: closed_jobs.len(),
        still_active,
        skipped,
        errors,
        closed_jobs,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closes_date_comparison() {
        assert!(is_past_closes_date("2026-12-10", "2026-12-18"));
        assert!(!is_past_closes_date("2026-12-18", "2026-12-18"));
        assert!(!is_past_closes_date("2026-12-25", "2026-12-18"));
        assert!(!is_past_closes_date("", "2026-12-18"));
        assert!(!is_past_closes_date("invalid", "2026-12-18"));
    }

    #[test]
    fn seek_classifier_handles_expired_active_and_cloudflare() {
        assert_eq!(
            classify_seek_response(200, r#"{"isExpired":true}"#),
            PruneVerdict::Closed("seek_expired".to_string())
        );
        assert_eq!(
            classify_seek_response(200, r#"{"status":"Expired"}"#),
            PruneVerdict::Closed("seek_expired".to_string())
        );
        assert_eq!(
            classify_seek_response(200, r#"{"isExpired":false,"status":"Active"}"#),
            PruneVerdict::Active
        );
        assert_eq!(
            classify_seek_response(403, "Attention Required! | Cloudflare"),
            PruneVerdict::Skipped("http_403".to_string())
        );
        assert_eq!(
            classify_seek_response(200, "Attention Required! | Cloudflare"),
            PruneVerdict::Skipped("cloudflare_challenge".to_string())
        );
        assert_eq!(
            classify_seek_response(404, ""),
            PruneVerdict::Closed("http_404".to_string())
        );
    }

    #[test]
    fn wfa_classifier_handles_closed_date_status_and_404() {
        assert_eq!(
            classify_wfa_response(200, r#"{"closedDate":"2026-12-01T00:00:00"}"#, "2026-12-18"),
            PruneVerdict::Closed("wfa_closed".to_string())
        );
        assert_eq!(
            classify_wfa_response(200, r#"{"closedDate":"2026-12-25T00:00:00","status":"Active"}"#, "2026-12-18"),
            PruneVerdict::Active
        );
        assert_eq!(
            classify_wfa_response(404, "", "2026-12-18"),
            PruneVerdict::Closed("http_404".to_string())
        );
    }

    #[test]
    fn generic_classifier_handles_404_410_429_and_gone_markers() {
        assert_eq!(
            classify_generic_response(404, ""),
            PruneVerdict::Closed("http_404".to_string())
        );
        assert_eq!(
            classify_generic_response(410, ""),
            PruneVerdict::Closed("http_410".to_string())
        );
        assert_eq!(
            classify_generic_response(429, "Too Many Requests"),
            PruneVerdict::Skipped("http_429".to_string())
        );
        assert_eq!(
            classify_generic_response(200, "Sorry, This Job Is No Longer Available."),
            PruneVerdict::Closed("page_closed".to_string())
        );
        assert_eq!(
            classify_generic_response(200, "<html><body>Apply now</body></html>"),
            PruneVerdict::Active
        );
    }
}
