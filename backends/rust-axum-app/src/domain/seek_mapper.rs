use crate::domain::types::SeekJobMetadata;
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

static ISO_DATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d{4}-\d{2}-\d{2}$").unwrap());
static WHITESPACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\r\n\t]+|\s+").unwrap());

fn clean_str(val: Option<&Value>) -> String {
    match val {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => WHITESPACE.replace_all(s, " ").trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(other) => WHITESPACE.replace_all(&other.to_string(), " ").trim().to_string(),
    }
}

pub fn parse_seek_api_item(item: Option<&Value>, fallback_seek_id: &str) -> SeekJobMetadata {
    let Some(obj) = item.and_then(|v| v.as_object()) else {
        return SeekJobMetadata {
            seek_id: fallback_seek_id.to_string(),
            ..Default::default()
        };
    };

    let cls = obj
        .get("classifications")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .and_then(|v| v.as_object());
    let loc = obj
        .get("locations")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .and_then(|v| v.as_object());

    let mut work_type = String::new();
    if let Some(arr) = obj.get("workTypes").and_then(|v| v.as_array()) {
        for o in arr {
            let c = clean_str(Some(o));
            if !c.is_empty() {
                work_type = c;
                break;
            }
        }
    }

    let mut bullet_points = Vec::new();
    if let Some(arr) = obj.get("bulletPoints").and_then(|v| v.as_array()) {
        for o in arr {
            let c = clean_str(Some(o));
            if !c.is_empty() {
                bullet_points.push(c);
            }
        }
    }

    let mut work_arrangement = String::new();
    if let Some(wa) = obj.get("workArrangements").and_then(|v| v.as_object()) {
        work_arrangement = clean_str(wa.get("displayText"));
        if work_arrangement.is_empty()
            && let Some(data_arr) = wa.get("data").and_then(|v| v.as_array())
        {
            let mut labels = Vec::new();
            for d in data_arr {
                if let Some(dm) = d.as_object() {
                    let text = match dm.get("label") {
                        Some(Value::Object(lo)) => clean_str(lo.get("text")),
                        other => clean_str(other),
                    };
                    if !text.is_empty() {
                        labels.push(text);
                    }
                }
            }
            work_arrangement = labels.join(", ");
        }
    }

    let raw_listing_date = clean_str(obj.get("listingDate"));
    let raw_date: String = raw_listing_date.chars().take(10).collect();
    let posted_date = if ISO_DATE.is_match(&raw_date) {
        raw_date
    } else {
        String::new()
    };

    let seek_id = obj
        .get("id")
        .filter(|v| !v.is_null())
        .map(|v| match v {
            Value::String(s) => s.clone(),
            Value::Number(n) => n.to_string(),
            other => other.to_string(),
        })
        .unwrap_or_else(|| fallback_seek_id.to_string());

    let title = clean_str(obj.get("title"));

    let mut company = clean_str(obj.get("companyName"));
    if company.is_empty()
        && let Some(adv) = obj.get("advertiser").and_then(|v| v.as_object())
    {
        company = clean_str(adv.get("description"));
    }
    if company.is_empty()
        && let Some(emp) = obj.get("employer").and_then(|v| v.as_object())
    {
        company = clean_str(emp.get("name"));
    }

    let classification = cls
        .and_then(|c| c.get("classification"))
        .and_then(|v| v.as_object())
        .map(|c| clean_str(c.get("description")))
        .unwrap_or_default();
    let subclassification = cls
        .and_then(|c| c.get("subclassification"))
        .and_then(|v| v.as_object())
        .map(|c| clean_str(c.get("description")))
        .unwrap_or_default();

    SeekJobMetadata {
        seek_id,
        title: title.clone(),
        role: title,
        company,
        location: loc.map(|l| clean_str(l.get("label"))).unwrap_or_default(),
        work_type,
        posted_date,
        salary_label: clean_str(obj.get("salaryLabel")),
        teaser: clean_str(obj.get("teaser")),
        bullet_points,
        classification,
        subclassification,
        work_arrangement,
    }
}
