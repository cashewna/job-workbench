use crate::domain::types::CatalogJob;
use regex::Regex;
use std::sync::LazyLock;
use url::Url;

static MULTI_WS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\r\n\t]+").unwrap());

#[derive(Clone, Debug)]
pub struct TrackerRowView {
    pub num: i64,
    pub date: String,
    pub company: String,
    pub role: String,
    pub score_label: String,
    pub status: String,
    pub pdf_status: String,
    pub report_ref: String,
    pub notes: String,
    pub url: String,
}

fn clean_pipe(s: &str) -> String {
    MULTI_WS
        .replace_all(s, " ")
        .replace('|', "/")
        .trim()
        .to_string()
}

fn format_url_cell(url: &str) -> String {
    let clean = url.trim();
    if clean.is_empty() {
        return "-".to_string();
    }
    if let Ok(parsed) = Url::parse(clean)
        && let Some(host) = parsed.host_str()
    {
        let short_host = host.strip_prefix("www.").unwrap_or(host);
        let label = if short_host.is_empty() { "link" } else { short_host };
        return format!("[{label}]({clean})");
    }
    clean_pipe(clean)
}

fn csv_cell(s: &str) -> String {
    if s.is_empty() {
        return String::new();
    }
    let single_line = s.replace("\r\n", " ").replace(['\r', '\n'], " ");
    if !single_line.contains(',') && !single_line.contains('"') {
        return single_line;
    }
    format!("\"{}\"", single_line.replace('"', "\"\""))
}

fn fmt_score(v: f64) -> String {
    let rounded = (v * 10.0).round() / 10.0;
    if (rounded - rounded.round()).abs() < 1e-9 {
        format!("{}", rounded.round() as i64)
    } else {
        format!("{rounded:.1}")
    }
}

pub fn to_tracker_markdown(rows: &[TrackerRowView]) -> String {
    let mut lines = Vec::with_capacity(rows.len() + 2);
    lines.push("| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |".to_string());
    lines.push("|---|------|---------|------|-------|--------|-----|--------|-------|-----|".to_string());
    for r in rows {
        let score = if r.score_label.is_empty() { "-" } else { &r.score_label };
        let pdf = if r.pdf_status.is_empty() { "❌" } else { &r.pdf_status };
        let rep = if r.report_ref.is_empty() { "-" } else { &r.report_ref };
        lines.push(format!(
            "| {} | {} | {} | {} | {} | {} | {} | {} | {} | {} |",
            r.num,
            clean_pipe(&r.date),
            clean_pipe(&r.company),
            clean_pipe(&r.role),
            clean_pipe(score),
            clean_pipe(&r.status),
            clean_pipe(pdf),
            clean_pipe(rep),
            clean_pipe(&r.notes),
            format_url_cell(&r.url)
        ));
    }
    format!("{}\n", lines.join("\n"))
}

pub fn to_jobs_csv(jobs: &[CatalogJob]) -> String {
    let mut lines = Vec::with_capacity(jobs.len() + 1);
    lines.push("id,sector,company,role,location,hills,metroCbd,workType,salary,timing,posted,closes,urgent,fresh,locScore,fitScore,licenceRisk,rating,resumeTrack,clMode,triageStatus,trackerNum,trackerStatus,primaryUrl,note".to_string());
    for j in jobs {
        let primary_url = j.links.first().map(|l| l.url.as_str()).unwrap_or("");
        let tracker_num = j.tracker_num.map(|n| n.to_string()).unwrap_or_default();
        let tracker_status = j.tracker_status.as_deref().unwrap_or("");
        let row = [
            csv_cell(&j.id),
            csv_cell(j.sector.as_str()),
            csv_cell(&j.company),
            csv_cell(&j.role),
            csv_cell(&j.location),
            j.hills.to_string(),
            j.metro_cbd.to_string(),
            csv_cell(&j.work_type),
            csv_cell(&j.salary),
            csv_cell(&j.timing),
            csv_cell(&j.posted),
            csv_cell(&j.closes),
            j.urgent.to_string(),
            j.fresh.to_string(),
            fmt_score(j.loc_score),
            fmt_score(j.fit_score),
            j.licence_risk.to_string(),
            fmt_score(j.rating),
            csv_cell(j.resume_track.as_str()),
            csv_cell(j.cl_mode.as_str()),
            csv_cell(j.triage_status.as_str()),
            tracker_num,
            csv_cell(tracker_status),
            csv_cell(primary_url),
            csv_cell(&j.note),
        ]
        .join(",");
        lines.push(row);
    }
    format!("{}\n", lines.join("\n"))
}
