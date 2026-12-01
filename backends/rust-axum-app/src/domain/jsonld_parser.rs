use crate::domain::types::JsonLdLookupResult;
use regex::Regex;
use serde_json::{Map, Value};
use std::sync::LazyLock;

static LD_SCRIPT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?is)<script[^>]+type=["']application/ld\+json["'][^>]*>(.*?)</script>"#).unwrap()
});
static TITLE_TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap());
static HTML_TAGS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>").unwrap());
static WHITESPACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\r\n\t]+|\s+").unwrap());
static ISO_DATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d{4}-\d{2}-\d{2}$").unwrap());

fn clean_str(val: Option<&Value>) -> String {
    match val {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => WHITESPACE.replace_all(s, " ").trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(other) => WHITESPACE.replace_all(&other.to_string(), " ").trim().to_string(),
    }
}

fn clean_plain(s: &str) -> String {
    WHITESPACE.replace_all(s, " ").trim().to_string()
}

fn decode_basic_html_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

fn is_job_posting_type(val: Option<&Value>) -> bool {
    match val {
        Some(Value::Array(arr)) => arr
            .iter()
            .any(|v| clean_str(Some(v)).to_lowercase() == "jobposting"),
        other => clean_str(other).to_lowercase() == "jobposting",
    }
}

fn find_job_posting(node: &Value) -> Option<&Map<String, Value>> {
    match node {
        Value::Array(arr) => {
            for item in arr {
                if let Some(found) = find_job_posting(item) {
                    return Some(found);
                }
            }
            None
        }
        Value::Object(obj) => {
            if is_job_posting_type(obj.get("@type")) {
                return Some(obj);
            }
            if let Some(Value::Array(graph)) = obj.get("@graph") {
                for item in graph {
                    if let Some(found) = find_job_posting(item) {
                        return Some(found);
                    }
                }
            }
            None
        }
        _ => None,
    }
}

fn extract_location(job_loc: Option<&Value>) -> String {
    let first = match job_loc {
        Some(Value::Array(arr)) => arr.first(),
        other => other,
    };
    let Some(Value::Object(map)) = first else {
        return clean_str(first);
    };
    if let Some(Value::Object(addr)) = map.get("address") {
        let parts: Vec<String> = [
            clean_str(addr.get("addressLocality")),
            clean_str(addr.get("addressRegion")),
        ]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect();
        return parts.join(", ");
    }
    clean_str(map.get("name"))
}

pub fn parse_generic_html_job(html: &str) -> JsonLdLookupResult {
    for caps in LD_SCRIPT.captures_iter(html) {
        let raw_json = &caps[1];
        if let Ok(parsed) = serde_json::from_str::<Value>(raw_json)
            && let Some(jp) = find_job_posting(&parsed)
        {
            let emp_type = match jp.get("employmentType") {
                Some(Value::Array(arr)) if !arr.is_empty() => clean_str(arr.first()),
                other => clean_str(other),
            };
            let date_raw = jp
                .get("datePosted")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let date_prefix: String = date_raw.chars().take(10).collect();
            let posted_date = if ISO_DATE.is_match(&date_prefix) {
                date_prefix
            } else {
                String::new()
            };

            let company = match jp.get("hiringOrganization") {
                Some(Value::Object(org)) => clean_str(org.get("name")),
                other => clean_str(other),
            };
            let raw_desc = jp
                .get("description")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let stripped = clean_plain(&HTML_TAGS.replace_all(raw_desc, " "));
            let teaser: String = stripped.chars().take(280).collect();

            return JsonLdLookupResult {
                fetched: true,
                source: Some("json-ld".to_string()),
                role: clean_str(jp.get("title")),
                company,
                location: extract_location(jp.get("jobLocation")),
                work_type: emp_type,
                posted_date,
                teaser,
                page_title: String::new(),
                reason: String::new(),
            };
        }
    }

    if let Some(caps) = TITLE_TAG.captures(html) {
        let page_title = clean_plain(&decode_basic_html_entities(&caps[1]));
        if !page_title.is_empty() {
            return JsonLdLookupResult {
                fetched: false,
                source: Some("html-title".to_string()),
                page_title,
                reason: "Structured JobPosting metadata not found; please confirm fields manually.".to_string(),
                ..Default::default()
            };
        }
    }

    JsonLdLookupResult {
        fetched: false,
        source: None,
        reason: "No structured job metadata found; please fill fields manually.".to_string(),
        ..Default::default()
    }
}
