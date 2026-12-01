use crate::domain::types::{JobInput, TrackerIndex, TrackerMatch, TriageStatus};
use crate::domain::url::{
    extract_wfa_id, norm_key, normalize_seek_url, strip_query_and_trailing_slash,
    strip_trailing_slash,
};
use regex::Regex;
use std::sync::LazyLock;

static PENDING_HEADER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^##\s+Pending\b").unwrap());
static ANY_H2: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^##\s+").unwrap());
static META_PREFIX: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(?:posted|source|closes):").unwrap());
static BRACKET_SUFFIX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[([^\]]+)\]\s*$").unwrap());
static CASUAL_VACATION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)Casual/Vacation").unwrap());
static POSTED_DATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)posted:\s*(\d{4}-\d{2}-\d{2})").unwrap());
static CLOSES_DATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)closes\s+(\d{4}-\d{2}-\d{2})").unwrap());
static HREF_LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\((https?://[^)]+)\)").unwrap());

static WT_CASUAL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bcasual\b").unwrap());
static WT_PART_TIME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bpart[- ]time\b").unwrap());
static WT_INTERN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bintern(?:ship)?\b").unwrap());
static WT_INTERN_META: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\binternship\b").unwrap());
static WT_CONTRACT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bcontract\b|\btemp\b|\bftc\b").unwrap());
static WT_FULL_TIME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bfull[- ]time\b").unwrap());
static WT_ENTRY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bentry level\b").unwrap());

fn unescape_md(s: &str) -> String {
    s.replace("\\|", "|")
        .replace("\\[", "[")
        .replace("\\]", "]")
        .trim()
        .to_string()
}

fn split_row_cells(line: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut cur = String::new();
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' && chars.peek() == Some(&'|') {
            chars.next();
            cur.push('|');
            continue;
        }
        if c == '|' {
            parts.push(unescape_md(cur.trim()));
            cur.clear();
        } else {
            cur.push(c);
        }
    }
    parts.push(unescape_md(cur.trim()));
    parts
}

fn extract_work_type(role: &str, meta: &str) -> (String, String) {
    if let Some(m) = BRACKET_SUFFIX.find(role)
        && let Some(caps) = BRACKET_SUFFIX.captures(role)
    {
        return (
            role[..m.start()].trim().to_string(),
            CASUAL_VACATION.replace_all(&caps[1], "Casual").to_string(),
        );
    }
    if WT_CASUAL.is_match(meta) {
        return (role.to_string(), "Casual".to_string());
    }
    if WT_PART_TIME.is_match(meta) {
        return (role.to_string(), "Part time".to_string());
    }
    if WT_INTERN.is_match(role) || WT_INTERN_META.is_match(meta) {
        return (role.to_string(), "Internship".to_string());
    }
    if WT_CONTRACT.is_match(meta) {
        return (role.to_string(), "Contract / Temp".to_string());
    }
    if WT_FULL_TIME.is_match(meta) {
        return (role.to_string(), "Full time".to_string());
    }
    if WT_ENTRY.is_match(meta) {
        return (role.to_string(), "Entry level".to_string());
    }
    (role.to_string(), "Not specified".to_string())
}

pub fn parse_pipeline_text(md: &str) -> Vec<JobInput> {
    let mut entries = Vec::new();
    if md.is_empty() {
        return entries;
    }
    let mut in_pending = false;

    for raw_line in md.lines() {
        let line = raw_line.trim();
        if PENDING_HEADER.is_match(line) {
            in_pending = true;
            continue;
        }
        if ANY_H2.is_match(line) {
            if in_pending {
                break;
            }
            continue;
        }
        if !in_pending || !line.starts_with("- [ ] ") {
            continue;
        }

        let payload = line[6..].trim();
        let cells = split_row_cells(payload);
        if cells.len() < 3 {
            continue;
        }

        let raw_url = cells[0].clone();
        let company = if cells[1].is_empty() {
            "Unknown".to_string()
        } else {
            cells[1].clone()
        };
        let raw_role = if cells[2].is_empty() {
            "Role".to_string()
        } else {
            cells[2].clone()
        };
        let mut location = String::new();
        let mut meta = String::new();

        if cells.len() == 4 {
            if META_PREFIX.is_match(&cells[3]) {
                meta = cells[3].clone();
            } else {
                location = cells[3].clone();
            }
        } else if cells.len() >= 5 {
            location = cells[3].clone();
            meta = cells[4..].join(" | ");
        }

        let (role_clean, work_type) = extract_work_type(&raw_role, &meta);
        let posted = POSTED_DATE
            .captures(&meta)
            .map(|c| c[1].to_string())
            .unwrap_or_default();
        let closes = CLOSES_DATE
            .captures(&meta)
            .map(|c| c[1].to_string())
            .unwrap_or_default();
        let link_info = normalize_seek_url(&raw_url);

        entries.push(JobInput {
            raw_url: Some(raw_url),
            url: link_info.url,
            portal: Some(link_info.portal),
            link_label: Some(link_info.label),
            seek_id: link_info.seek_id,
            company,
            role: role_clean,
            location: Some(if location.is_empty() {
                "Sydney NSW".to_string()
            } else {
                location
            }),
            work_type: Some(work_type),
            posted: Some(posted),
            closes: Some(closes),
            raw_meta: Some(meta),
            triage_status: Some(TriageStatus::Todo),
        });
    }
    entries
}

pub fn parse_tracker_text(md: &str) -> TrackerIndex {
    let mut index = TrackerIndex::default();
    if md.is_empty() {
        return index;
    }

    for raw_line in md.lines() {
        let line = raw_line.trim();
        if !line.starts_with('|') {
            continue;
        }
        let raw_cols: Vec<&str> = line.split('|').collect();
        if raw_cols.len() < 9 {
            continue;
        }
        let cols: Vec<String> = raw_cols[1..raw_cols.len() - 1]
            .iter()
            .map(|c| c.trim().to_string())
            .collect();
        if cols.len() < 7 {
            continue;
        }
        let Ok(num) = cols[0].parse::<i64>() else {
            continue;
        };
        if num <= 0 {
            continue;
        }

        let company = cols[2].clone();
        let role = cols[3].clone();
        let score = cols[4].clone();
        let status = cols[5].replace("**", "").trim().to_string();
        let url_cell = cols.get(9).map(String::as_str).unwrap_or("");
        let url = HREF_LINK
            .captures(url_cell)
            .map(|c| c[1].trim().to_string())
            .unwrap_or_default();

        let rec = TrackerMatch {
            num,
            company: company.clone(),
            role: role.clone(),
            score,
            status,
            url: url.clone(),
        };

        if !url.is_empty() {
            index.by_url.insert(strip_trailing_slash(Some(&url)), rec.clone());
            index
                .by_url
                .insert(strip_query_and_trailing_slash(Some(&url)), rec.clone());
            let norm = normalize_seek_url(&url);
            if let Some(sid) = norm.seek_id {
                index.by_seek_id.insert(sid, rec.clone());
            }
            if let Some(wid) = extract_wfa_id(Some(&url)) {
                index.by_wfa_id.insert(wid, rec.clone());
            }
        }
        index
            .by_company_role
            .insert(norm_key(Some(&company), Some(&role)), rec);
    }

    index
}
