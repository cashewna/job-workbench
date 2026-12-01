use crate::domain::jsonld_parser::parse_generic_html_job;
use crate::domain::seek_mapper::parse_seek_api_item;
use crate::domain::url::normalize_seek_url;
use reqwest::Client;
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;
use url::Url;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LookupResponsePayload {
    pub fetched: bool,
    pub source: Option<String>,
    pub reason: Option<String>,
    pub canonical_url: String,
    pub portal: String,
    pub external_id: Option<String>,
    pub role: String,
    pub company: String,
    pub location: String,
    pub work_type: String,
    pub posted_date: String,
    pub salary_label: String,
    pub teaser: String,
    pub bullet_points: Vec<String>,
    pub classification: String,
    pub subclassification: String,
    pub work_arrangement: String,
    pub page_title: String,
}

pub enum ScrapeFetchError {
    Timeout(String),
    Other(String),
}

fn empty_lookup(
    canonical_url: String,
    portal: String,
    external_id: Option<String>,
    reason: String,
) -> LookupResponsePayload {
    LookupResponsePayload {
        fetched: false,
        source: None,
        reason: Some(reason),
        canonical_url,
        portal,
        external_id,
        role: String::new(),
        company: String::new(),
        location: String::new(),
        work_type: String::new(),
        posted_date: String::new(),
        salary_label: String::new(),
        teaser: String::new(),
        bullet_points: Vec::new(),
        classification: String::new(),
        subclassification: String::new(),
        work_arrangement: String::new(),
        page_title: String::new(),
    }
}

pub async fn lookup_job_metadata(
    client: &Client,
    raw_url: &str,
    seek_base_url: &str,
) -> LookupResponsePayload {
    let norm = normalize_seek_url(raw_url);
    if let Some(ref seek_id) = norm.seek_id {
        let Ok(mut url) = Url::parse(seek_base_url) else {
            return empty_lookup(
                norm.url,
                norm.portal,
                Some(seek_id.clone()),
                format!("Invalid seekBaseUrl: {seek_base_url}"),
            );
        };
        url.query_pairs_mut()
            .append_pair("siteKey", "AU-Main")
            .append_pair("jobId", seek_id);

        let res = match client
            .get(url)
            .timeout(Duration::from_secs(12))
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                return empty_lookup(
                    norm.url,
                    norm.portal,
                    Some(seek_id.clone()),
                    format!("SEEK lookup failed: {e}"),
                );
            }
        };

        if !res.status().is_success() {
            return empty_lookup(
                norm.url,
                norm.portal,
                Some(seek_id.clone()),
                format!("Upstream SEEK API returned HTTP {}", res.status().as_u16()),
            );
        }

        let body: Value = match res.json().await {
            Ok(v) => v,
            Err(e) => {
                return empty_lookup(
                    norm.url,
                    norm.portal,
                    Some(seek_id.clone()),
                    format!("SEEK lookup failed: {e}"),
                );
            }
        };
        let item = body
            .get("data")
            .and_then(|v| v.as_array())
            .and_then(|arr| arr.first());
        let Some(item_val) = item else {
            return empty_lookup(
                norm.url,
                norm.portal,
                Some(seek_id.clone()),
                "No SEEK listing found for jobId".to_string(),
            );
        };
        let mapped = parse_seek_api_item(Some(item_val), seek_id);
        return LookupResponsePayload {
            fetched: true,
            source: Some("seek-v5-api".to_string()),
            reason: None,
            canonical_url: norm.url,
            portal: norm.portal,
            external_id: Some(seek_id.clone()),
            role: mapped.role,
            company: mapped.company,
            location: mapped.location,
            work_type: mapped.work_type,
            posted_date: mapped.posted_date,
            salary_label: mapped.salary_label,
            teaser: mapped.teaser,
            bullet_points: mapped.bullet_points,
            classification: mapped.classification,
            subclassification: mapped.subclassification,
            work_arrangement: mapped.work_arrangement,
            page_title: String::new(),
        };
    }

    let res = match client
        .get(&norm.url)
        .header("accept", "text/html,application/xhtml+xml")
        .timeout(Duration::from_secs(12))
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return empty_lookup(
                norm.url,
                norm.portal,
                None,
                format!("Page lookup failed: {e}"),
            );
        }
    };

    if !res.status().is_success() {
        return empty_lookup(
            norm.url,
            norm.portal,
            None,
            format!("Page fetch returned HTTP {}", res.status().as_u16()),
        );
    }

    let html = match res.text().await {
        Ok(t) => t,
        Err(e) => {
            return empty_lookup(
                norm.url,
                norm.portal,
                None,
                format!("Page lookup failed: {e}"),
            );
        }
    };

    let parsed = parse_generic_html_job(&html);
    LookupResponsePayload {
        fetched: parsed.fetched,
        source: parsed.source,
        reason: if parsed.reason.is_empty() {
            None
        } else {
            Some(parsed.reason)
        },
        canonical_url: norm.url,
        portal: norm.portal,
        external_id: None,
        role: parsed.role,
        company: parsed.company,
        location: parsed.location,
        work_type: parsed.work_type,
        posted_date: parsed.posted_date,
        salary_label: String::new(),
        teaser: parsed.teaser,
        bullet_points: Vec::new(),
        classification: String::new(),
        subclassification: String::new(),
        work_arrangement: String::new(),
        page_title: parsed.page_title,
    }
}

const SEEK_SEARCH_KEYWORDS: &[&str] = &[
    "graduate software engineer",
    "junior software developer",
    "software engineer intern",
    "technology graduate",
    "IT support",
    "helpdesk",
    "technical support",
    "service desk analyst",
    "desktop support",
    "junior devops",
    "office administrator",
    "retail assistant",
];

async fn fetch_single_seek_query(client: &Client, url: Url) -> Result<Vec<Value>, ScrapeFetchError> {
    let res = client
        .get(url)
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                ScrapeFetchError::Timeout(format!("SEEK search timed out: {e}"))
            } else {
                ScrapeFetchError::Other(format!("SEEK search failed: {e}"))
            }
        })?;

    if !res.status().is_success() {
        return Err(ScrapeFetchError::Other(format!(
            "SEEK search returned HTTP {}",
            res.status().as_u16()
        )));
    }

    let body: Value = res
        .json()
        .await
        .map_err(|e| ScrapeFetchError::Other(format!("SEEK search invalid JSON: {e}")))?;
    Ok(body
        .get("data")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default())
}

pub async fn fetch_seek_search_items(
    client: &Client,
    seek_base_url: &str,
    since_days: i64,
) -> Result<Vec<Value>, ScrapeFetchError> {
    let mut join_set = tokio::task::JoinSet::new();
    for (idx, kw) in SEEK_SEARCH_KEYWORDS.iter().enumerate() {
        let mut url = Url::parse(seek_base_url)
            .map_err(|e| ScrapeFetchError::Other(format!("Invalid seekBaseUrl: {e}")))?;
        url.query_pairs_mut()
            .append_pair("siteKey", "AU-Main")
            .append_pair("where", "Sydney NSW")
            .append_pair("keywords", kw)
            .append_pair("daterange", &since_days.to_string())
            .append_pair("page", "1")
            .append_pair("pageSize", "50");
        let client_clone = client.clone();
        join_set.spawn(async move {
            let res = fetch_single_seek_query(&client_clone, url).await;
            (idx, res)
        });
    }

    let mut ordered: Vec<(usize, Result<Vec<Value>, ScrapeFetchError>)> =
        Vec::with_capacity(SEEK_SEARCH_KEYWORDS.len());
    while let Some(joined) = join_set.join_next().await {
        match joined {
            Ok(pair) => ordered.push(pair),
            Err(e) => ordered.push((
                usize::MAX,
                Err(ScrapeFetchError::Other(format!("SEEK task failed: {e}"))),
            )),
        }
    }
    ordered.sort_by_key(|(idx, _)| *idx);

    let mut merged = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();
    let mut success_count = 0usize;
    let mut first_err: Option<ScrapeFetchError> = None;
    let mut timeout_err: Option<ScrapeFetchError> = None;

    for (_, res) in ordered {
        match res {
            Ok(items) => {
                success_count += 1;
                for item in items {
                    let id_key = match item.get("id") {
                        Some(Value::String(s)) => s.trim().to_string(),
                        Some(Value::Number(n)) => n.to_string(),
                        _ => String::new(),
                    };
                    if !id_key.is_empty() && !seen_ids.insert(id_key) {
                        continue;
                    }
                    merged.push(item);
                }
            }
            Err(e) => match e {
                ScrapeFetchError::Timeout(msg) => {
                    if timeout_err.is_none() {
                        timeout_err = Some(ScrapeFetchError::Timeout(msg.clone()));
                    }
                    if first_err.is_none() {
                        first_err = Some(ScrapeFetchError::Timeout(msg));
                    }
                }
                other => {
                    if first_err.is_none() {
                        first_err = Some(other);
                    }
                }
            },
        }
    }

    if success_count == 0 {
        return Err(timeout_err
            .or(first_err)
            .unwrap_or_else(|| ScrapeFetchError::Other("SEEK search failed".to_string())));
    }

    Ok(merged)
}
