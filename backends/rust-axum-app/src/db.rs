use crate::domain::exporters::TrackerRowView;
use crate::domain::profile::{CompiledProfile, ProfileOverrides, default_example_profile};
use crate::domain::seek_mapper::parse_seek_api_item;
use crate::domain::triage::{classify_and_score_with_profile, compare_catalog_jobs};
use crate::domain::types::{
    CatalogCounts, CatalogJob, EffortReportInput, EffortRowInput, JdIntel, JobInput, JobLink,
    TrackerMatch, TriageStatus,
};
use crate::domain::url::{
    extract_wfa_id, make_job_id, norm_key, normalize_seek_url, strip_query_and_trailing_slash,
    strip_trailing_slash,
};
use chrono::Utc;
use regex::Regex;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, LazyLock, Mutex};

const MIGRATION_V1_SQL: &str = include_str!("../../../db/migrations/V1__init.sql");
const MIGRATION_V2_SQL: &str = include_str!("../../../db/migrations/V2__profile_settings.sql");
static REF_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bRef:\s*([A-Za-z0-9._-]+)").unwrap());

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmailSyncUpdateInput {
    pub existing_id: i64,
    #[serde(default)]
    pub from_status: String,
    pub to_status: String,
    pub event_date: String,
    #[serde(default)]
    pub sources: Vec<String>,
    #[serde(default)]
    pub subject: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmailSyncInsertInput {
    pub date: String,
    pub company: String,
    pub role: String,
    pub status: String,
    #[serde(default)]
    pub via: String,
    #[serde(default)]
    pub sources: Vec<String>,
    #[serde(default)]
    pub subject: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmailSyncApplyResult {
    pub applied_updates: usize,
    pub applied_inserts: usize,
    pub updated_ids: Vec<i64>,
    pub inserted_ids: Vec<i64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplicationStatusUpdateResult {
    pub id: i64,
    pub from_status: String,
    pub to_status: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceRecord {
    pub id: i64,
    pub application_id: i64,
    pub filename: String,
    pub storage_rel_path: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub sha256: String,
    pub href: String,
    pub created_at: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplicationRecord {
    pub id: i64,
    pub job_id: Option<String>,
    pub applied_date: String,
    pub company: String,
    pub role: String,
    pub score_label: String,
    pub status: String,
    pub via: String,
    pub url: String,
    pub notes: String,
    pub pdf_status: String,
    pub report_ref: String,
    pub evidence: Vec<EvidenceRecord>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Clone, Debug)]
pub struct CreateApplicationInput<'a> {
    pub job_id: Option<&'a str>,
    pub applied_date: &'a str,
    pub company: &'a str,
    pub role: &'a str,
    pub score_label: &'a str,
    pub status: &'a str,
    pub via: &'a str,
    pub url: &'a str,
    pub notes: &'a str,
}

#[derive(Clone, Debug)]
pub struct AddJobInputPayload {
    pub url: String,
    pub canonical_url: String,
    pub portal: String,
    pub link_label: String,
    pub external_id: Option<String>,
    pub company: String,
    pub role: String,
    pub location: String,
    pub work_type: String,
    pub posted_date: String,
    pub closes_date: String,
    pub raw_meta: String,
    pub intel: Option<JdIntel>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScrapeRunRow {
    pub run_id: i64,
    pub portal: String,
    pub since_days: i64,
    pub dry_run: bool,
    pub status: String,
    pub fetched_count: i64,
    pub added_count: i64,
    pub duplicate_count: i64,
    pub error_message: String,
    pub started_at: String,
    pub finished_at: Option<String>,
}

struct JobJoinedRow {
    id: String,
    portal: String,
    external_id: Option<String>,
    canonical_url: String,
    company: String,
    role: String,
    location_raw: String,
    work_type: String,
    posted_date: String,
    closes_date: String,
    raw_meta: String,
    triage_status: String,
    intel: Option<JdIntel>,
}

struct AppSummaryRow {
    id: i64,
    job_id: Option<String>,
    company: String,
    role: String,
    score_label: String,
    status: String,
    url: String,
    applied_date: String,
}

pub struct WorkbenchRepository {
    conn: Mutex<Connection>,
    profile: Arc<CompiledProfile>,
}

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn encode_uri_component_filename(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => {
                out.push(b as char);
            }
            _ => {
                out.push('%');
                out.push_str(&format!("{b:02X}"));
            }
        }
    }
    out
}

fn extract_ref(notes: &str, report_ref: &str) -> String {
    if let Some(caps) = REF_RE.captures(notes) {
        return caps[1].to_string();
    }
    report_ref.trim().to_string()
}

fn parse_bullet_points_json(raw: Option<&str>) -> Vec<String> {
    let Some(s) = raw.filter(|t| !t.is_empty()) else {
        return Vec::new();
    };
    match serde_json::from_str::<Vec<Value>>(s) {
        Ok(arr) => arr
            .into_iter()
            .filter_map(|v| match v {
                Value::String(s) => Some(s),
                Value::Null => None,
                other => Some(other.to_string()),
            })
            .collect(),
        Err(_) => Vec::new(),
    }
}

impl WorkbenchRepository {
    pub fn open(db_path: &Path) -> Result<Self, String> {
        Self::open_with_profile(db_path, Arc::new(default_example_profile().clone()))
    }

    pub fn open_with_profile(db_path: &Path, profile: Arc<CompiledProfile>) -> Result<Self, String> {
        if let Some(parent) = db_path.parent()
            && !parent.as_os_str().is_empty()
        {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed creating DB parent directory {}: {e}", parent.display()))?;
        }

        let conn = Connection::open(db_path)
            .map_err(|e| format!("Failed opening SQLite DB {}: {e}", db_path.display()))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;
             PRAGMA synchronous = NORMAL;",
        )
        .map_err(|e| format!("Failed applying SQLite PRAGMAs: {e}"))?;

        let has_jobs: Option<String> = conn
            .query_row(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='jobs'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed checking sqlite_master: {e}"))?;

        if has_jobs.is_none() {
            conn.execute_batch(MIGRATION_V1_SQL)
                .map_err(|e| format!("Failed running V1__init.sql migration: {e}"))?;
        }

        let has_settings: Option<String> = conn
            .query_row(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='profile_settings'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed checking sqlite_master profile_settings: {e}"))?;

        if has_settings.is_none() {
            conn.execute_batch(MIGRATION_V2_SQL)
                .map_err(|e| format!("Failed running V2__profile_settings.sql migration: {e}"))?;
        }

        Ok(Self {
            conn: Mutex::new(conn),
            profile,
        })
    }

    pub fn ping(&self) -> Result<(), String> {
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        guard
            .query_row("SELECT 1", [], |row| row.get::<_, i64>(0))
            .map_err(|e| format!("DB ping failed: {e}"))?;
        Ok(())
    }

    pub fn load_active_catalog(&self, today_iso: &str) -> Result<(CatalogCounts, Vec<CatalogJob>, usize), String> {
        let (job_rows, links_by_job, app_rows) = {
            let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
            let mut stmt = guard
                .prepare(
                    "SELECT j.id, j.portal, j.external_id, j.canonical_url, j.company, j.role,
                            j.location_raw, j.work_type, j.posted_date, j.closes_date, j.raw_meta, j.triage_status,
                            i.salary_label, i.teaser, i.bullet_points_json, i.classification,
                            i.subclassification, i.work_arrangement, i.location_label,
                            i.resolved_loc_ovr, i.fit_score_ovr, i.oferta_score,
                            i.jd_summary, i.closed, i.licence_risk_ovr, i.source AS intel_source
                     FROM jobs j
                     LEFT JOIN job_intel i ON i.job_id = j.id
                     WHERE COALESCE(i.closed, 0) = 0",
                )
                .map_err(|e| format!("Prepare active jobs failed: {e}"))?;

            let job_iter = stmt
                .query_map([], |row| {
                    let intel_source: Option<String> = row.get(25)?;
                    let intel = if intel_source.is_some() {
                        let bp_raw: Option<String> = row.get(14)?;
                        let closed_int: Option<i64> = row.get(23)?;
                        let lic_int: Option<i64> = row.get(24)?;
                        Some(JdIntel {
                            salary_label: row.get(12)?,
                            teaser: row.get(13)?,
                            bullet_points: Some(parse_bullet_points_json(bp_raw.as_deref())),
                            criteria: None,
                            classification: row.get(15)?,
                            subclassification: row.get(16)?,
                            work_arrangement: row.get(17)?,
                            location_label: row.get(18)?,
                            resolved_location: row.get(19)?,
                            fit_score: row.get(20)?,
                            oferta_score: row.get(21)?,
                            jd_summary: row.get(22)?,
                            closed: Some(closed_int.unwrap_or(0) == 1),
                            licence_risk: lic_int.map(|v| v == 1),
                            source: intel_source,
                        })
                    } else {
                        None
                    };
                    Ok(JobJoinedRow {
                        id: row.get(0)?,
                        portal: row.get::<_, Option<String>>(1)?.unwrap_or_else(|| "Other".to_string()),
                        external_id: row.get(2)?,
                        canonical_url: row.get(3)?,
                        company: row.get(4)?,
                        role: row.get(5)?,
                        location_raw: row
                            .get::<_, Option<String>>(6)?
                            .unwrap_or_else(|| self.profile.location.default_location.clone()),
                        work_type: row.get::<_, Option<String>>(7)?.unwrap_or_else(|| "Not specified".to_string()),
                        posted_date: row.get::<_, Option<String>>(8)?.unwrap_or_default(),
                        closes_date: row.get::<_, Option<String>>(9)?.unwrap_or_default(),
                        raw_meta: row.get::<_, Option<String>>(10)?.unwrap_or_default(),
                        triage_status: row.get::<_, Option<String>>(11)?.unwrap_or_else(|| "Todo".to_string()),
                        intel,
                    })
                })
                .map_err(|e| format!("Query active jobs failed: {e}"))?;

            let mut job_rows = Vec::new();
            for r in job_iter {
                job_rows.push(r.map_err(|e| format!("Read job row failed: {e}"))?);
            }

            let mut link_stmt = guard
                .prepare("SELECT job_id, label, portal, url FROM job_links ORDER BY id ASC")
                .map_err(|e| format!("Prepare links failed: {e}"))?;
            let link_iter = link_stmt
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        JobLink {
                            label: row.get(1)?,
                            portal: row.get(2)?,
                            url: row.get(3)?,
                        },
                    ))
                })
                .map_err(|e| format!("Query links failed: {e}"))?;
            let mut links_by_job: HashMap<String, Vec<JobLink>> = HashMap::new();
            for item in link_iter {
                let (jid, link) = item.map_err(|e| format!("Read link failed: {e}"))?;
                links_by_job.entry(jid).or_default().push(link);
            }

            let mut app_stmt = guard
                .prepare(
                    "SELECT id, job_id, company, role, score_label, status, url, applied_date
                     FROM applications ORDER BY id DESC",
                )
                .map_err(|e| format!("Prepare apps failed: {e}"))?;
            let app_iter = app_stmt
                .query_map([], |row| {
                    Ok(AppSummaryRow {
                        id: row.get(0)?,
                        job_id: row.get(1)?,
                        company: row.get::<_, Option<String>>(2)?.unwrap_or_default(),
                        role: row.get::<_, Option<String>>(3)?.unwrap_or_default(),
                        score_label: row.get::<_, Option<String>>(4)?.unwrap_or_default(),
                        status: row.get::<_, Option<String>>(5)?.unwrap_or_default(),
                        url: row.get::<_, Option<String>>(6)?.unwrap_or_default(),
                        applied_date: row.get::<_, Option<String>>(7)?.unwrap_or_default(),
                    })
                })
                .map_err(|e| format!("Query apps failed: {e}"))?;
            let mut app_rows = Vec::new();
            for a in app_iter {
                app_rows.push(a.map_err(|e| format!("Read app row failed: {e}"))?);
            }

            (job_rows, links_by_job, app_rows)
        };

        let mut app_by_job_id: HashMap<String, TrackerMatch> = HashMap::new();
        let mut app_by_url: HashMap<String, TrackerMatch> = HashMap::new();
        let mut app_by_seek: HashMap<String, TrackerMatch> = HashMap::new();
        let mut app_by_wfa: HashMap<String, TrackerMatch> = HashMap::new();
        let mut app_by_cr: HashMap<String, TrackerMatch> = HashMap::new();
        let month_prefix: String = today_iso.chars().take(7).collect();
        let mut month_applied = 0_usize;

        for ar in app_rows {
            if ar.applied_date.starts_with(&month_prefix) {
                month_applied += 1;
            }
            let tm = TrackerMatch {
                num: ar.id,
                company: ar.company,
                role: ar.role,
                score: ar.score_label,
                status: ar.status,
                url: ar.url,
            };
            if let Some(ref jid) = ar.job_id {
                app_by_job_id.entry(jid.clone()).or_insert_with(|| tm.clone());
            }
            if !tm.url.is_empty() {
                let s1 = strip_trailing_slash(Some(&tm.url));
                let s2 = strip_query_and_trailing_slash(Some(&tm.url));
                app_by_url.entry(s1).or_insert_with(|| tm.clone());
                app_by_url.entry(s2).or_insert_with(|| tm.clone());
                let norm = normalize_seek_url(&tm.url);
                if let Some(sid) = norm.seek_id {
                    app_by_seek.entry(sid).or_insert_with(|| tm.clone());
                }
                if let Some(wid) = extract_wfa_id(Some(&tm.url)) {
                    app_by_wfa.entry(wid).or_insert_with(|| tm.clone());
                }
            }
            let cr_key = norm_key(Some(&tm.company), Some(&tm.role));
            app_by_cr.entry(cr_key).or_insert(tm);
        }

        let mut jobs = Vec::with_capacity(job_rows.len());
        let mut counts = CatalogCounts::default();

        for jr in job_rows {
            let links = links_by_job.get(&jr.id).cloned().unwrap_or_else(|| {
                vec![JobLink {
                    label: jr.portal.clone(),
                    portal: jr.portal.clone(),
                    url: jr.canonical_url.clone(),
                }]
            });
            let seek_id = if jr.portal == "SEEK" {
                jr.external_id.clone()
            } else {
                None
            };
            let triage_status = TriageStatus::parse(&jr.triage_status).unwrap_or(TriageStatus::Todo);
            let input = JobInput {
                raw_url: Some(jr.canonical_url.clone()),
                url: jr.canonical_url.clone(),
                portal: Some(jr.portal.clone()),
                link_label: Some(links[0].label.clone()),
                seek_id: seek_id.clone(),
                company: jr.company.clone(),
                role: jr.role.clone(),
                location: Some(jr.location_raw),
                work_type: Some(jr.work_type.clone()),
                posted: Some(jr.posted_date.clone()),
                closes: Some(jr.closes_date.clone()),
                raw_meta: Some(jr.raw_meta),
                triage_status: Some(triage_status),
            };

            let scored = classify_and_score_with_profile(&input, Some(today_iso), jr.intel.as_ref(), &self.profile);

            let tr = app_by_job_id
                .get(&jr.id)
                .or_else(|| app_by_url.get(&strip_trailing_slash(Some(&jr.canonical_url))))
                .or_else(|| app_by_url.get(&strip_query_and_trailing_slash(Some(&jr.canonical_url))))
                .or_else(|| seek_id.as_ref().and_then(|sid| app_by_seek.get(sid)))
                .or_else(|| extract_wfa_id(Some(&jr.canonical_url)).and_then(|wid| app_by_wfa.get(&wid)))
                .or_else(|| app_by_cr.get(&norm_key(Some(&jr.company), Some(&jr.role))));

            let rec = CatalogJob {
                id: jr.id,
                sector: scored.sector,
                company: jr.company,
                role: jr.role,
                location: scored.resolved_location,
                hills: scored.hills,
                metro_cbd: scored.metro_cbd,
                work_type: if jr.work_type.is_empty() {
                    "Not specified".to_string()
                } else {
                    jr.work_type
                },
                salary: scored.salary,
                timing: scored.timing,
                posted: jr.posted_date,
                closes: jr.closes_date,
                urgent: scored.urgent,
                fresh: scored.fresh,
                loc_score: scored.loc_score,
                fit_score: scored.fit_score,
                licence_risk: scored.licence_risk,
                rating: scored.rating,
                resume_track: scored.resume_track,
                cl_mode: scored.cl_mode,
                note: scored.note,
                triage_status,
                tracker_num: tr.map(|t| t.num),
                tracker_status: tr.map(|t| t.status.clone()),
                links,
            };

            counts.total += 1;
            if rec.fresh {
                counts.fresh += 1;
            }
            match rec.sector {
                crate::domain::types::Sector::Tech => counts.tech += 1,
                crate::domain::types::Sector::OfficeAdmin => counts.office_admin += 1,
                crate::domain::types::Sector::Retail => counts.retail += 1,
                crate::domain::types::Sector::Other => counts.other += 1,
            }
            if rec.hills {
                counts.hills += 1;
            }
            if rec.metro_cbd {
                counts.metro_cbd += 1;
            }
            if rec.urgent {
                counts.urgent += 1;
            }

            jobs.push(rec);
        }

        jobs.sort_by(compare_catalog_jobs);
        Ok((counts, jobs, month_applied))
    }

    pub fn get_job_record_by_id(&self, job_id: &str, today_iso: &str) -> Result<Option<CatalogJob>, String> {
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let jr: Option<JobJoinedRow> = guard
            .query_row(
                "SELECT j.id, j.portal, j.external_id, j.canonical_url, j.company, j.role,
                        j.location_raw, j.work_type, j.posted_date, j.closes_date, j.raw_meta, j.triage_status,
                        i.salary_label, i.teaser, i.bullet_points_json, i.classification,
                        i.subclassification, i.work_arrangement, i.location_label,
                        i.resolved_loc_ovr, i.fit_score_ovr, i.oferta_score,
                        i.jd_summary, i.closed, i.licence_risk_ovr, i.source AS intel_source
                 FROM jobs j
                 LEFT JOIN job_intel i ON i.job_id = j.id
                 WHERE j.id = ?1",
                params![job_id],
                |row| {
                    let intel_source: Option<String> = row.get(25)?;
                    let intel = if intel_source.is_some() {
                        let bp_raw: Option<String> = row.get(14)?;
                        let closed_int: Option<i64> = row.get(23)?;
                        let lic_int: Option<i64> = row.get(24)?;
                        Some(JdIntel {
                            salary_label: row.get(12)?,
                            teaser: row.get(13)?,
                            bullet_points: Some(parse_bullet_points_json(bp_raw.as_deref())),
                            criteria: None,
                            classification: row.get(15)?,
                            subclassification: row.get(16)?,
                            work_arrangement: row.get(17)?,
                            location_label: row.get(18)?,
                            resolved_location: row.get(19)?,
                            fit_score: row.get(20)?,
                            oferta_score: row.get(21)?,
                            jd_summary: row.get(22)?,
                            closed: Some(closed_int.unwrap_or(0) == 1),
                            licence_risk: lic_int.map(|v| v == 1),
                            source: intel_source,
                        })
                    } else {
                        None
                    };
                    Ok(JobJoinedRow {
                        id: row.get(0)?,
                        portal: row.get::<_, Option<String>>(1)?.unwrap_or_else(|| "Other".to_string()),
                        external_id: row.get(2)?,
                        canonical_url: row.get(3)?,
                        company: row.get(4)?,
                        role: row.get(5)?,
                        location_raw: row
                            .get::<_, Option<String>>(6)?
                            .unwrap_or_else(|| self.profile.location.default_location.clone()),
                        work_type: row.get::<_, Option<String>>(7)?.unwrap_or_else(|| "Not specified".to_string()),
                        posted_date: row.get::<_, Option<String>>(8)?.unwrap_or_default(),
                        closes_date: row.get::<_, Option<String>>(9)?.unwrap_or_default(),
                        raw_meta: row.get::<_, Option<String>>(10)?.unwrap_or_default(),
                        triage_status: row.get::<_, Option<String>>(11)?.unwrap_or_else(|| "Todo".to_string()),
                        intel,
                    })
                },
            )
            .optional()
            .map_err(|e| format!("Query job by id failed: {e}"))?;

        let Some(jr) = jr else {
            return Ok(None);
        };

        let mut link_stmt = guard
            .prepare("SELECT label, portal, url FROM job_links WHERE job_id = ?1 ORDER BY id ASC")
            .map_err(|e| format!("Prepare links failed: {e}"))?;
        let link_iter = link_stmt
            .query_map(params![job_id], |row| {
                Ok(JobLink {
                    label: row.get(0)?,
                    portal: row.get(1)?,
                    url: row.get(2)?,
                })
            })
            .map_err(|e| format!("Query links failed: {e}"))?;
        let mut links = Vec::new();
        for l in link_iter {
            links.push(l.map_err(|e| format!("Read link failed: {e}"))?);
        }
        if links.is_empty() {
            links.push(JobLink {
                label: jr.portal.clone(),
                portal: jr.portal.clone(),
                url: jr.canonical_url.clone(),
            });
        }

        let app: Option<(i64, String)> = guard
            .query_row(
                "SELECT id, status FROM applications WHERE job_id = ?1 ORDER BY id DESC LIMIT 1",
                params![job_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("Query app for job failed: {e}"))?;

        drop(link_stmt);
        drop(guard);

        let seek_id = if jr.portal == "SEEK" {
            jr.external_id.clone()
        } else {
            None
        };
        let triage_status = TriageStatus::parse(&jr.triage_status).unwrap_or(TriageStatus::Todo);
        let input = JobInput {
            raw_url: Some(jr.canonical_url.clone()),
            url: jr.canonical_url,
            portal: Some(jr.portal),
            link_label: Some(links[0].label.clone()),
            seek_id,
            company: jr.company.clone(),
            role: jr.role.clone(),
            location: Some(jr.location_raw),
            work_type: Some(jr.work_type.clone()),
            posted: Some(jr.posted_date.clone()),
            closes: Some(jr.closes_date.clone()),
            raw_meta: Some(jr.raw_meta),
            triage_status: Some(triage_status),
        };
        let scored = classify_and_score_with_profile(&input, Some(today_iso), jr.intel.as_ref(), &self.profile);

        Ok(Some(CatalogJob {
            id: jr.id,
            sector: scored.sector,
            company: jr.company,
            role: jr.role,
            location: scored.resolved_location,
            hills: scored.hills,
            metro_cbd: scored.metro_cbd,
            work_type: if jr.work_type.is_empty() {
                "Not specified".to_string()
            } else {
                jr.work_type
            },
            salary: scored.salary,
            timing: scored.timing,
            posted: jr.posted_date,
            closes: jr.closes_date,
            urgent: scored.urgent,
            fresh: scored.fresh,
            loc_score: scored.loc_score,
            fit_score: scored.fit_score,
            licence_risk: scored.licence_risk,
            rating: scored.rating,
            resume_track: scored.resume_track,
            cl_mode: scored.cl_mode,
            note: scored.note,
            triage_status,
            tracker_num: app.as_ref().map(|a| a.0),
            tracker_status: app.map(|a| a.1),
            links,
        }))
    }

    pub fn find_duplicate_job_id(
        &self,
        canonical_url: &str,
        portal: &str,
        external_id: Option<&str>,
    ) -> Result<Option<String>, String> {
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let by_url: Option<String> = guard
            .query_row(
                "SELECT id FROM jobs WHERE canonical_url = ?1 LIMIT 1",
                params![canonical_url],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Find dup by URL failed: {e}"))?;
        if by_url.is_some() {
            return Ok(by_url);
        }
        if let Some(ext_id) = external_id.filter(|s| !s.is_empty()) {
            let by_ext: Option<String> = guard
                .query_row(
                    "SELECT id FROM jobs WHERE portal = ?1 AND external_id = ?2 LIMIT 1",
                    params![portal, ext_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|e| format!("Find dup by external_id failed: {e}"))?;
            if by_ext.is_some() {
                return Ok(by_ext);
            }
        }
        Ok(None)
    }

    pub fn insert_job(&self, payload: &AddJobInputPayload, today_iso: &str) -> Result<CatalogJob, String> {
        let id = {
            let mut guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
            Self::insert_job_locked(&mut guard, payload, &self.profile.location.default_location)?
        };
        self.get_job_record_by_id(&id, today_iso)?
            .ok_or_else(|| format!("Inserted job {id} missing immediately after commit"))
    }

    fn insert_job_locked(
        conn: &mut Connection,
        payload: &AddJobInputPayload,
        default_location: &str,
    ) -> Result<String, String> {
        let now = now_iso();
        let seek_arg = if payload.portal == "SEEK" {
            payload.external_id.as_deref()
        } else {
            None
        };
        let base_id = make_job_id(
            seek_arg,
            Some(&payload.portal),
            &payload.canonical_url,
            &payload.company,
            &payload.role,
        );
        let exists: Option<String> = conn
            .query_row("SELECT id FROM jobs WHERE id = ?1", params![&base_id], |row| row.get(0))
            .optional()
            .map_err(|e| format!("Check existing id failed: {e}"))?;
        let id = if exists.is_some() {
            format!("{base_id}-{}", Utc::now().timestamp_millis())
        } else {
            base_id
        };

        let raw_meta = if !payload.raw_meta.is_empty() {
            payload.raw_meta.clone()
        } else {
            let wt = if payload.work_type.is_empty() {
                "Not specified"
            } else {
                &payload.work_type
            };
            let posted_suffix = if payload.posted_date.is_empty() {
                String::new()
            } else {
                format!("; posted: {}", payload.posted_date)
            };
            format!("source: {}; {wt}{posted_suffix}", payload.link_label)
        };

        let loc = if payload.location.is_empty() {
            default_location
        } else {
            &payload.location
        };
        let wt = if payload.work_type.is_empty() {
            "Not specified"
        } else {
            &payload.work_type
        };
        let link_label = if payload.link_label.is_empty() {
            &payload.portal
        } else {
            &payload.link_label
        };

        let tx = conn
            .transaction()
            .map_err(|e| format!("Begin insert_job tx failed: {e}"))?;
        tx.execute(
            "INSERT INTO jobs (
                id, portal, external_id, canonical_url, company, role,
                location_raw, work_type, posted_date, closes_date, raw_meta,
                triage_status, pipeline_stage, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'Todo', 'Pending', ?12, ?13)",
            params![
                &id,
                &payload.portal,
                payload.external_id.as_deref(),
                &payload.canonical_url,
                &payload.company,
                &payload.role,
                loc,
                wt,
                &payload.posted_date,
                &payload.closes_date,
                &raw_meta,
                &now,
                &now
            ],
        )
        .map_err(|e| format!("Insert job failed: {e}"))?;

        tx.execute(
            "INSERT INTO job_links (job_id, portal, label, url, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![&id, &payload.portal, link_label, &payload.canonical_url, &now],
        )
        .map_err(|e| format!("Insert job_link failed: {e}"))?;

        if let Some(ref intel) = payload.intel {
            Self::upsert_intel_tx(&tx, &id, intel, &now)?;
        }

        tx.commit().map_err(|e| format!("Commit insert_job tx failed: {e}"))?;
        Ok(id)
    }

    pub fn upsert_intel(&self, job_id: &str, intel: &JdIntel, today_iso: &str) -> Result<Option<CatalogJob>, String> {
        {
            let mut guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
            let exists: Option<String> = guard
                .query_row("SELECT id FROM jobs WHERE id = ?1", params![job_id], |row| row.get(0))
                .optional()
                .map_err(|e| format!("Check job exists failed: {e}"))?;
            if exists.is_none() {
                return Ok(None);
            }
            let now = now_iso();
            let tx = guard
                .transaction()
                .map_err(|e| format!("Begin upsert_intel tx failed: {e}"))?;
            Self::upsert_intel_tx(&tx, job_id, intel, &now)?;
            tx.commit().map_err(|e| format!("Commit upsert_intel tx failed: {e}"))?;
        }
        self.get_job_record_by_id(job_id, today_iso)
    }

    fn upsert_intel_tx(tx: &rusqlite::Transaction<'_>, job_id: &str, intel: &JdIntel, now: &str) -> Result<(), String> {
        let bp_json = serde_json::to_string(intel.bullet_points.as_deref().unwrap_or(&[]))
            .unwrap_or_else(|_| "[]".to_string());
        let closed_int = if intel.closed.unwrap_or(false) { 1_i64 } else { 0_i64 };
        let lic_int = intel.licence_risk.map(|b| if b { 1_i64 } else { 0_i64 });
        tx.execute(
            "INSERT INTO job_intel (
                job_id, salary_label, teaser, bullet_points_json, classification,
                subclassification, work_arrangement, location_label, resolved_loc_ovr,
                fit_score_ovr, oferta_score, jd_summary, closed, licence_risk_ovr,
                source, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
             ON CONFLICT(job_id) DO UPDATE SET
                salary_label = excluded.salary_label,
                teaser = excluded.teaser,
                bullet_points_json = excluded.bullet_points_json,
                classification = excluded.classification,
                subclassification = excluded.subclassification,
                work_arrangement = excluded.work_arrangement,
                location_label = excluded.location_label,
                resolved_loc_ovr = excluded.resolved_loc_ovr,
                fit_score_ovr = excluded.fit_score_ovr,
                oferta_score = excluded.oferta_score,
                jd_summary = excluded.jd_summary,
                closed = excluded.closed,
                licence_risk_ovr = excluded.licence_risk_ovr,
                source = excluded.source,
                updated_at = excluded.updated_at",
            params![
                job_id,
                intel.salary_label.as_deref().unwrap_or(""),
                intel.teaser.as_deref().unwrap_or(""),
                bp_json,
                intel.classification.as_deref().unwrap_or(""),
                intel.subclassification.as_deref().unwrap_or(""),
                intel.work_arrangement.as_deref().unwrap_or(""),
                intel.location_label.as_deref().unwrap_or(""),
                intel.resolved_location.as_deref(),
                intel.fit_score,
                intel.oferta_score,
                intel.jd_summary.as_deref().unwrap_or(""),
                closed_int,
                lic_int,
                intel.source.as_deref().unwrap_or("workbench"),
                now
            ],
        )
        .map_err(|e| format!("Upsert job_intel failed: {e}"))?;
        Ok(())
    }

    pub fn update_triage(&self, job_id: &str, status: TriageStatus) -> Result<Option<(String, TriageStatus, String)>, String> {
        let updated_at = now_iso();
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let changes = guard
            .execute(
                "UPDATE jobs SET triage_status = ?1, updated_at = ?2 WHERE id = ?3",
                params![status.as_str(), &updated_at, job_id],
            )
            .map_err(|e| format!("Update triage failed: {e}"))?;
        if changes == 0 {
            return Ok(None);
        }
        Ok(Some((job_id.to_string(), status, updated_at)))
    }

    pub fn get_non_todo_states(&self) -> Result<HashMap<String, TriageStatus>, String> {
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let mut stmt = guard
            .prepare("SELECT id, triage_status FROM jobs WHERE triage_status != 'Todo'")
            .map_err(|e| format!("Prepare state query failed: {e}"))?;
        let iter = stmt
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
            .map_err(|e| format!("Query state failed: {e}"))?;
        let mut map = HashMap::new();
        for item in iter {
            let (id, st_str) = item.map_err(|e| format!("Read state row failed: {e}"))?;
            if let Some(st) = TriageStatus::parse(&st_str) {
                map.insert(id, st);
            }
        }
        Ok(map)
    }

    pub fn update_states_batch(&self, statuses: &HashMap<String, TriageStatus>) -> Result<usize, String> {
        let updated_at = now_iso();
        let mut guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let tx = guard
            .transaction()
            .map_err(|e| format!("Begin batch state tx failed: {e}"))?;
        let mut updated = 0_usize;
        {
            let mut stmt = tx
                .prepare("UPDATE jobs SET triage_status = ?1, updated_at = ?2 WHERE id = ?3")
                .map_err(|e| format!("Prepare batch state update failed: {e}"))?;
            for (id, st) in statuses {
                let changes = stmt
                    .execute(params![st.as_str(), &updated_at, id])
                    .map_err(|e| format!("Execute batch state update failed: {e}"))?;
                updated += changes;
            }
        }
        tx.commit().map_err(|e| format!("Commit batch state tx failed: {e}"))?;
        Ok(updated)
    }

    pub fn create_scrape_run(&self, portal: &str, since_days: i64, dry_run: bool) -> Result<ScrapeRunRow, String> {
        let started_at = now_iso();
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        guard
            .execute(
                "INSERT INTO scrape_runs (portal, since_days, dry_run, status, started_at)
                 VALUES (?1, ?2, ?3, 'running', ?4)",
                params![portal, since_days, if dry_run { 1_i64 } else { 0_i64 }, &started_at],
            )
            .map_err(|e| format!("Insert scrape_run failed: {e}"))?;
        let run_id = guard.last_insert_rowid();
        Ok(ScrapeRunRow {
            run_id,
            portal: portal.to_string(),
            since_days,
            dry_run,
            status: "running".to_string(),
            fetched_count: 0,
            added_count: 0,
            duplicate_count: 0,
            error_message: String::new(),
            started_at,
            finished_at: None,
        })
    }

    pub fn finish_scrape_run(
        &self,
        run_id: i64,
        status: &str,
        fetched_count: i64,
        added_count: i64,
        duplicate_count: i64,
        error_message: &str,
    ) -> Result<ScrapeRunRow, String> {
        let finished_at = now_iso();
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        guard
            .execute(
                "UPDATE scrape_runs
                 SET status = ?1, fetched_count = ?2, added_count = ?3, duplicate_count = ?4,
                     error_message = ?5, finished_at = ?6
                 WHERE id = ?7",
                params![
                    status,
                    fetched_count,
                    added_count,
                    duplicate_count,
                    error_message,
                    &finished_at,
                    run_id
                ],
            )
            .map_err(|e| format!("Update scrape_run failed: {e}"))?;
        guard
            .query_row(
                "SELECT id, portal, since_days, dry_run, status, fetched_count, added_count,
                        duplicate_count, error_message, started_at, finished_at
                 FROM scrape_runs WHERE id = ?1",
                params![run_id],
                |row| {
                    Ok(ScrapeRunRow {
                        run_id: row.get(0)?,
                        portal: row.get(1)?,
                        since_days: row.get(2)?,
                        dry_run: row.get::<_, i64>(3)? == 1,
                        status: row.get(4)?,
                        fetched_count: row.get(5)?,
                        added_count: row.get(6)?,
                        duplicate_count: row.get(7)?,
                        error_message: row.get::<_, Option<String>>(8)?.unwrap_or_default(),
                        started_at: row.get(9)?,
                        finished_at: row.get(10)?,
                    })
                },
            )
            .map_err(|e| format!("Select scrape_run failed: {e}"))
    }

    pub fn apply_scrape_items(&self, items: &[Value], dry_run: bool, today_iso: &str) -> Result<(i64, i64, i64), String> {
        let mapped: Vec<_> = items.iter().map(|it| parse_seek_api_item(Some(it), "")).collect();
        let fetched_count = mapped.len() as i64;
        let mut added_count = 0_i64;
        let mut duplicate_count = 0_i64;

        for meta in mapped {
            if meta.seek_id.is_empty() || meta.title.is_empty() {
                continue;
            }
            let canonical_url = format!("https://www.seek.com.au/job/{}", meta.seek_id);
            if self
                .find_duplicate_job_id(&canonical_url, "SEEK", Some(&meta.seek_id))?
                .is_some()
            {
                duplicate_count += 1;
                continue;
            }
            if !dry_run {
                let wt = if meta.work_type.is_empty() {
                    "Full time".to_string()
                } else {
                    meta.work_type.clone()
                };
                let posted_suffix = if meta.posted_date.is_empty() {
                    String::new()
                } else {
                    format!("; posted: {}", meta.posted_date)
                };
                let payload = AddJobInputPayload {
                    url: canonical_url.clone(),
                    canonical_url,
                    portal: "SEEK".to_string(),
                    link_label: "SEEK".to_string(),
                    external_id: Some(meta.seek_id.clone()),
                    company: if meta.company.is_empty() {
                        "Unknown".to_string()
                    } else {
                        meta.company
                    },
                    role: meta.role,
                    location: if meta.location.is_empty() {
                        self.profile.location.default_location.clone()
                    } else {
                        meta.location.clone()
                    },
                    work_type: if meta.work_type.is_empty() {
                        "Not specified".to_string()
                    } else {
                        meta.work_type
                    },
                    posted_date: if meta.posted_date.is_empty() {
                        today_iso.to_string()
                    } else {
                        meta.posted_date
                    },
                    closes_date: String::new(),
                    raw_meta: format!("source: SEEK; {wt}{posted_suffix}"),
                    intel: Some(JdIntel {
                        salary_label: Some(meta.salary_label),
                        teaser: Some(meta.teaser),
                        bullet_points: Some(meta.bullet_points),
                        classification: Some(meta.classification),
                        subclassification: Some(meta.subclassification),
                        work_arrangement: Some(meta.work_arrangement),
                        location_label: Some(meta.location),
                        source: Some("seek-v5-api".to_string()),
                        ..Default::default()
                    }),
                };
                let mut guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
                Self::insert_job_locked(&mut guard, &payload, &self.profile.location.default_location)?;
            }
            added_count += 1;
        }

        Ok((fetched_count, added_count, duplicate_count))
    }

    pub fn create_application(&self, params: &CreateApplicationInput<'_>) -> Result<i64, String> {
        let now = now_iso();
        let eff_status = if params.status.is_empty() {
            "Applied"
        } else {
            params.status
        };
        let mut guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let tx = guard
            .transaction()
            .map_err(|e| format!("Begin create_application tx failed: {e}"))?;

        let resolved_job_id: Option<String> = match params.job_id.filter(|s| !s.is_empty()) {
            Some(jid) => tx
                .query_row("SELECT id FROM jobs WHERE id = ?1", params![jid], |row| row.get(0))
                .optional()
                .map_err(|e| format!("Lookup job_id failed: {e}"))?,
            None => None,
        };

        tx.execute(
            "INSERT INTO applications (
                job_id, applied_date, company, role, score_label, status,
                via, url, notes, pdf_status, report_ref, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, '❌', '-', ?10, ?11)",
            params![
                resolved_job_id.as_deref(),
                params.applied_date,
                params.company,
                params.role,
                params.score_label,
                eff_status,
                params.via,
                params.url,
                params.notes,
                &now,
                &now
            ],
        )
        .map_err(|e| format!("Insert application failed: {e}"))?;
        let app_id = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO status_events (application_id, event_date, from_status, to_status, source, note, created_at)
             VALUES (?1, ?2, '', ?3, 'workbench', 'Logged via workbench API', ?4)",
            params![app_id, params.applied_date, eff_status, &now],
        )
        .map_err(|e| format!("Insert status_event failed: {e}"))?;

        if let Some(ref jid) = resolved_job_id {
            tx.execute(
                "UPDATE jobs SET pipeline_stage = 'Processed', updated_at = ?1 WHERE id = ?2",
                params![&now, jid],
            )
            .map_err(|e| format!("Mark job processed failed: {e}"))?;
        }

        tx.commit().map_err(|e| format!("Commit create_application failed: {e}"))?;
        Ok(app_id)
    }

    pub fn application_exists(&self, app_id: i64) -> Result<bool, String> {
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let found: Option<i64> = guard
            .query_row("SELECT id FROM applications WHERE id = ?1", params![app_id], |row| row.get(0))
            .optional()
            .map_err(|e| format!("Check app exists failed: {e}"))?;
        Ok(found.is_some())
    }

    pub fn count_evidence_for_app(&self, app_id: i64) -> Result<i64, String> {
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        guard
            .query_row(
                "SELECT COUNT(*) FROM evidence_files WHERE application_id = ?1",
                params![app_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Count evidence failed: {e}"))
    }

    pub fn evidence_filename_exists(&self, app_id: i64, filename: &str) -> Result<bool, String> {
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let found: Option<i64> = guard
            .query_row(
                "SELECT id FROM evidence_files WHERE application_id = ?1 AND filename = ?2",
                params![app_id, filename],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Check evidence filename failed: {e}"))?;
        Ok(found.is_some())
    }

    pub fn insert_evidence_file(
        &self,
        application_id: i64,
        filename: &str,
        storage_rel_path: &str,
        mime_type: &str,
        size_bytes: i64,
        sha256: &str,
    ) -> Result<EvidenceRecord, String> {
        let created_at = now_iso();
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        guard
            .execute(
                "INSERT INTO evidence_files (application_id, filename, storage_rel_path, mime_type, size_bytes, sha256, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    application_id,
                    filename,
                    storage_rel_path,
                    mime_type,
                    size_bytes,
                    sha256,
                    &created_at
                ],
            )
            .map_err(|e| format!("Insert evidence_file failed: {e}"))?;
        let id = guard.last_insert_rowid();
        Ok(EvidenceRecord {
            id,
            application_id,
            filename: filename.to_string(),
            storage_rel_path: storage_rel_path.to_string(),
            mime_type: mime_type.to_string(),
            size_bytes,
            sha256: sha256.to_string(),
            href: format!(
                "/api/applications/{application_id}/evidence/{}",
                encode_uri_component_filename(filename)
            ),
            created_at,
        })
    }

    pub fn get_application_record(&self, app_id: i64) -> Result<Option<ApplicationRecord>, String> {
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let row: Option<ApplicationRecord> = guard
            .query_row(
                "SELECT id, job_id, applied_date, company, role, score_label, status, via, url,
                        notes, pdf_status, report_ref, created_at, updated_at
                 FROM applications WHERE id = ?1",
                params![app_id],
                |r| {
                    Ok(ApplicationRecord {
                        id: r.get(0)?,
                        job_id: r.get(1)?,
                        applied_date: r.get(2)?,
                        company: r.get(3)?,
                        role: r.get(4)?,
                        score_label: r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                        status: r.get::<_, Option<String>>(6)?.unwrap_or_else(|| "Applied".to_string()),
                        via: r.get::<_, Option<String>>(7)?.unwrap_or_default(),
                        url: r.get::<_, Option<String>>(8)?.unwrap_or_default(),
                        notes: r.get::<_, Option<String>>(9)?.unwrap_or_default(),
                        pdf_status: r.get::<_, Option<String>>(10)?.unwrap_or_default(),
                        report_ref: r.get::<_, Option<String>>(11)?.unwrap_or_default(),
                        evidence: Vec::new(),
                        created_at: r.get(12)?,
                        updated_at: r.get(13)?,
                    })
                },
            )
            .optional()
            .map_err(|e| format!("Select application failed: {e}"))?;

        let Some(mut app) = row else {
            return Ok(None);
        };

        let mut ev_stmt = guard
            .prepare(
                "SELECT id, application_id, filename, storage_rel_path, mime_type, size_bytes, sha256, created_at
                 FROM evidence_files WHERE application_id = ?1 ORDER BY filename ASC, id ASC",
            )
            .map_err(|e| format!("Prepare evidence query failed: {e}"))?;
        let ev_iter = ev_stmt
            .query_map(params![app_id], |er| {
                let aid: i64 = er.get(1)?;
                let filename: String = er.get(2)?;
                Ok(EvidenceRecord {
                    id: er.get(0)?,
                    application_id: aid,
                    href: format!(
                        "/api/applications/{aid}/evidence/{}",
                        encode_uri_component_filename(&filename)
                    ),
                    filename,
                    storage_rel_path: er.get(3)?,
                    mime_type: er.get(4)?,
                    size_bytes: er.get(5)?,
                    sha256: er.get(6)?,
                    created_at: er.get(7)?,
                })
            })
            .map_err(|e| format!("Query evidence failed: {e}"))?;
        for ev in ev_iter {
            app.evidence
                .push(ev.map_err(|e| format!("Read evidence row failed: {e}"))?);
        }

        Ok(Some(app))
    }

    pub fn build_effort_report(&self, from: &str, to: &str, generated_on: &str) -> Result<EffortReportInput, String> {
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let mut app_stmt = guard
            .prepare(
                "SELECT a.id, a.applied_date, a.company, a.role, a.status, a.via, a.url, a.notes, a.report_ref,
                        (SELECT se.event_date FROM status_events se WHERE se.application_id = a.id ORDER BY se.event_date ASC, se.id ASC LIMIT 1) AS first_event_date
                 FROM applications a
                 ORDER BY a.id ASC",
            )
            .map_err(|e| format!("Prepare effort report apps failed: {e}"))?;

        struct RawApp {
            id: i64,
            applied_date: String,
            company: String,
            role: String,
            status: String,
            via: String,
            url: String,
            notes: String,
            report_ref: String,
            first_event_date: Option<String>,
        }

        let app_iter = app_stmt
            .query_map([], |r| {
                Ok(RawApp {
                    id: r.get(0)?,
                    applied_date: r.get(1)?,
                    company: r.get(2)?,
                    role: r.get(3)?,
                    status: r.get::<_, Option<String>>(4)?.unwrap_or_else(|| "Applied".to_string()),
                    via: r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                    url: r.get::<_, Option<String>>(6)?.unwrap_or_default(),
                    notes: r.get::<_, Option<String>>(7)?.unwrap_or_default(),
                    report_ref: r.get::<_, Option<String>>(8)?.unwrap_or_default(),
                    first_event_date: r.get(9)?,
                })
            })
            .map_err(|e| format!("Query effort apps failed: {e}"))?;

        let mut raw_apps = Vec::new();
        for a in app_iter {
            raw_apps.push(a.map_err(|e| format!("Read effort app failed: {e}"))?);
        }

        let mut ev_stmt = guard
            .prepare("SELECT application_id, filename FROM evidence_files ORDER BY filename ASC, id ASC")
            .map_err(|e| format!("Prepare effort evidence failed: {e}"))?;
        let ev_iter = ev_stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| format!("Query effort evidence failed: {e}"))?;

        let mut ev_map: HashMap<i64, Vec<String>> = HashMap::new();
        for item in ev_iter {
            let (aid, fname) = item.map_err(|e| format!("Read effort evidence failed: {e}"))?;
            ev_map.entry(aid).or_default().push(fname);
        }

        let mut rows = Vec::new();
        let mut with_evidence = 0_usize;
        let mut missing_evidence = 0_usize;

        for ar in raw_apps {
            let (eff_date, date_basis) = match ar.first_event_date {
                Some(ref fe) if fe.len() == 10 => (fe.clone(), "status-log".to_string()),
                _ => (ar.applied_date.clone(), "tracker".to_string()),
            };
            if eff_date.as_str() < from || eff_date.as_str() > to {
                continue;
            }
            let files = ev_map.remove(&ar.id).unwrap_or_default();
            if !files.is_empty() {
                with_evidence += 1;
            } else {
                missing_evidence += 1;
            }
            let reference = extract_ref(&ar.notes, &ar.report_ref);
            rows.push(EffortRowInput {
                num: ar.id,
                date: eff_date,
                date_basis,
                company: ar.company,
                role: ar.role,
                status: ar.status,
                via: ar.via,
                reference,
                url: ar.url,
                evidence_files: files,
            });
        }

        Ok(EffortReportInput {
            from: from.to_string(),
            to: to.to_string(),
            generated_on: generated_on.to_string(),
            total: rows.len(),
            with_evidence,
            missing_evidence,
            rows,
        })
    }

    pub fn get_tracker_rows_for_export(&self) -> Result<Vec<TrackerRowView>, String> {
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let mut stmt = guard
            .prepare(
                "SELECT id, applied_date, company, role, score_label, status, pdf_status, report_ref, notes, url
                 FROM applications ORDER BY id ASC",
            )
            .map_err(|e| format!("Prepare tracker export failed: {e}"))?;
        let iter = stmt
            .query_map([], |r| {
                Ok(TrackerRowView {
                    num: r.get(0)?,
                    date: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    company: r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    role: r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                    score_label: r.get::<_, Option<String>>(4)?.unwrap_or_default(),
                    status: r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                    pdf_status: r.get::<_, Option<String>>(6)?.unwrap_or_default(),
                    report_ref: r.get::<_, Option<String>>(7)?.unwrap_or_default(),
                    notes: r.get::<_, Option<String>>(8)?.unwrap_or_default(),
                    url: r.get::<_, Option<String>>(9)?.unwrap_or_default(),
                })
            })
            .map_err(|e| format!("Query tracker export failed: {e}"))?;
        let mut out = Vec::new();
        for row in iter {
            out.push(row.map_err(|e| format!("Read tracker export row failed: {e}"))?);
        }
        Ok(out)
    }

    pub fn get_profile_overrides(&self) -> Result<ProfileOverrides, String> {
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let res = guard
            .query_row(
                "SELECT candidate_name, candidate_contact, home_label, metro_label, report_heading, report_footer, updated_at
                 FROM profile_settings WHERE id = 1",
                [],
                |row| {
                    Ok(ProfileOverrides {
                        candidate_name: row.get(0)?,
                        candidate_contact: row.get(1)?,
                        home_label: row.get(2)?,
                        metro_label: row.get(3)?,
                        report_heading: row.get(4)?,
                        report_footer: row.get(5)?,
                        updated_at: row.get(6)?,
                    })
                },
            )
            .optional()
            .map_err(|e| format!("Failed reading profile_settings: {e}"))?;
        Ok(res.unwrap_or_default())
    }

    pub fn upsert_profile_overrides(&self, input: &ProfileOverrides) -> Result<ProfileOverrides, String> {
        let updated_at = now_iso();
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        guard
            .execute(
                "INSERT INTO profile_settings (id, candidate_name, candidate_contact, home_label, metro_label, report_heading, report_footer, updated_at)
                 VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(id) DO UPDATE SET
                   candidate_name = excluded.candidate_name,
                   candidate_contact = excluded.candidate_contact,
                   home_label = excluded.home_label,
                   metro_label = excluded.metro_label,
                   report_heading = excluded.report_heading,
                   report_footer = excluded.report_footer,
                   updated_at = excluded.updated_at",
                params![
                    input.candidate_name,
                    input.candidate_contact,
                    input.home_label,
                    input.metro_label,
                    input.report_heading,
                    input.report_footer,
                    updated_at
                ],
            )
            .map_err(|e| format!("Failed updating profile_settings: {e}"))?;
        Ok(ProfileOverrides {
            candidate_name: input.candidate_name.clone(),
            candidate_contact: input.candidate_contact.clone(),
            home_label: input.home_label.clone(),
            metro_label: input.metro_label.clone(),
            report_heading: input.report_heading.clone(),
            report_footer: input.report_footer.clone(),
            updated_at: Some(updated_at),
        })
    }

    pub fn apply_email_sync(
        &self,
        updates: &[EmailSyncUpdateInput],
        inserts: &[EmailSyncInsertInput],
    ) -> Result<EmailSyncApplyResult, String> {
        let now = now_iso();
        let mut guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let tx = guard
            .transaction()
            .map_err(|e| format!("Begin apply_email_sync tx failed: {e}"))?;

        let mut updated_ids = Vec::new();
        for u in updates {
            let changes = tx
                .execute(
                    "UPDATE applications SET status = ?1, updated_at = ?2 WHERE id = ?3",
                    params![u.to_status.trim(), &now, u.existing_id],
                )
                .map_err(|e| format!("Update application #{} failed: {e}", u.existing_id))?;

            if changes > 0 {
                let src_label = if u.sources.is_empty() {
                    "email".to_string()
                } else {
                    u.sources.join("+")
                };
                let note: String = format!("{src_label}: {}", u.subject.trim())
                    .chars()
                    .take(240)
                    .collect();
                let from_status = if u.from_status.trim().is_empty() {
                    "-"
                } else {
                    u.from_status.trim()
                };
                tx.execute(
                    "INSERT INTO status_events (application_id, event_date, from_status, to_status, source, note, created_at)
                     VALUES (?1, ?2, ?3, ?4, 'email-sync', ?5, ?6)",
                    params![
                        u.existing_id,
                        u.event_date.trim(),
                        from_status,
                        u.to_status.trim(),
                        &note,
                        &now
                    ],
                )
                .map_err(|e| format!("Insert status_event for #{} failed: {e}", u.existing_id))?;
                updated_ids.push(u.existing_id);
            }
        }

        let mut inserted_ids = Vec::new();
        for ins in inserts {
            let src_label = if ins.sources.is_empty() {
                "email".to_string()
            } else {
                ins.sources.join("+")
            };
            let via = if ins.via.trim().is_empty() {
                "Direct"
            } else {
                ins.via.trim()
            };
            let note: String = format!("Auto-synced from {src_label}: {}", ins.subject.trim())
                .chars()
                .take(300)
                .collect();
            tx.execute(
                "INSERT INTO applications (job_id, applied_date, company, role, score_label, status, via, url, notes, pdf_status, report_ref, created_at, updated_at)
                 VALUES (NULL, ?1, ?2, ?3, '—', ?4, ?5, '', ?6, '—', '—', ?7, ?7)",
                params![
                    ins.date.trim(),
                    ins.company.trim(),
                    ins.role.trim(),
                    ins.status.trim(),
                    via,
                    &note,
                    &now
                ],
            )
            .map_err(|e| format!("Insert email-sync application failed: {e}"))?;
            let new_id = tx.last_insert_rowid();
            let event_note: String = ins.subject.trim().chars().take(240).collect();
            tx.execute(
                "INSERT INTO status_events (application_id, event_date, from_status, to_status, source, note, created_at)
                 VALUES (?1, ?2, '-', ?3, 'email-sync', ?4, ?5)",
                params![new_id, ins.date.trim(), ins.status.trim(), &event_note, &now],
            )
            .map_err(|e| format!("Insert initial status_event for #{new_id} failed: {e}"))?;
            inserted_ids.push(new_id);
        }

        tx.commit()
            .map_err(|e| format!("Commit apply_email_sync tx failed: {e}"))?;

        Ok(EmailSyncApplyResult {
            applied_updates: updated_ids.len(),
            applied_inserts: inserted_ids.len(),
            updated_ids,
            inserted_ids,
        })
    }

    pub fn update_application_status(
        &self,
        id: i64,
        new_status: &str,
        note: Option<&str>,
    ) -> Result<Option<ApplicationStatusUpdateResult>, String> {
        let now = now_iso();
        let event_date = &now[..10];
        let to_status = new_status.trim().to_string();
        let mut guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;

        let existing: Option<String> = guard
            .query_row(
                "SELECT status FROM applications WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Lookup application #{id} failed: {e}"))?;

        let Some(from_status) = existing else {
            return Ok(None);
        };

        let tx = guard
            .transaction()
            .map_err(|e| format!("Begin update_application_status tx failed: {e}"))?;
        tx.execute(
            "UPDATE applications SET status = ?1, updated_at = ?2 WHERE id = ?3",
            params![&to_status, &now, id],
        )
        .map_err(|e| format!("Update application #{id} status failed: {e}"))?;

        if from_status != to_status {
            let clean_note: String = note.unwrap_or("").trim().chars().take(240).collect();
            tx.execute(
                "INSERT INTO status_events (application_id, event_date, from_status, to_status, source, note, created_at)
                 VALUES (?1, ?2, ?3, ?4, 'manual-ui', ?5, ?6)",
                params![id, event_date, &from_status, &to_status, &clean_note, &now],
            )
            .map_err(|e| format!("Insert manual status_event for #{id} failed: {e}"))?;
        }

        tx.commit()
            .map_err(|e| format!("Commit update_application_status tx failed: {e}"))?;

        Ok(Some(ApplicationStatusUpdateResult {
            id,
            from_status,
            to_status,
            updated_at: now,
        }))
    }

    pub fn list_open_jobs_for_prune(&self) -> Result<Vec<PruneCandidate>, String> {
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let mut stmt = guard
            .prepare(
                "SELECT j.id, j.portal, j.external_id, j.canonical_url, j.company, j.role,
                        j.closes_date, j.triage_status
                 FROM jobs j
                 LEFT JOIN job_intel i ON i.job_id = j.id
                 WHERE COALESCE(i.closed, 0) = 0
                 ORDER BY j.created_at ASC",
            )
            .map_err(|e| format!("Prepare list_open_jobs_for_prune failed: {e}"))?;

        let rows = stmt
            .query_map([], |row| {
                Ok(PruneCandidate {
                    id: row.get(0)?,
                    portal: row
                        .get::<_, Option<String>>(1)?
                        .unwrap_or_else(|| "Other".to_string()),
                    external_id: row.get(2)?,
                    canonical_url: row.get(3)?,
                    company: row.get(4)?,
                    role: row.get(5)?,
                    closes_date: row.get::<_, Option<String>>(6)?.unwrap_or_default(),
                    triage_status: row
                        .get::<_, Option<String>>(7)?
                        .unwrap_or_else(|| "Todo".to_string()),
                })
            })
            .map_err(|e| format!("Query list_open_jobs_for_prune failed: {e}"))?;

        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| format!("Read prune candidate row failed: {e}"))?);
        }
        Ok(out)
    }

    pub fn mark_job_closed(&self, job_id: &str) -> Result<bool, String> {
        let now = now_iso();
        let guard = self.conn.lock().map_err(|e| format!("DB lock poisoned: {e}"))?;
        let changed = guard
            .execute(
                "INSERT INTO job_intel (job_id, closed, source, updated_at)
                 VALUES (?1, 1, 'prune-stale', ?2)
                 ON CONFLICT(job_id) DO UPDATE SET
                    closed = 1,
                    updated_at = excluded.updated_at",
                params![job_id, now],
            )
            .map_err(|e| format!("Mark job {job_id} closed failed: {e}"))?;
        Ok(changed > 0)
    }
}

#[derive(Clone, Debug)]
pub struct PruneCandidate {
    pub id: String,
    pub portal: String,
    pub external_id: Option<String>,
    pub canonical_url: String,
    pub company: String,
    pub role: String,
    pub closes_date: String,
    pub triage_status: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_db_path(name: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("jw-{name}-{}-{nanos}.db", std::process::id()))
    }

    #[test]
    fn apply_email_sync_updates_and_inserts_with_status_events() {
        let path = temp_db_path("email-sync");
        let repo = WorkbenchRepository::open(&path).expect("open temp db");

        {
            let guard = repo.conn.lock().unwrap();
            guard
                .execute(
                    "INSERT INTO applications (id, job_id, applied_date, company, role, score_label, status, via, url, notes, pdf_status, report_ref, created_at, updated_at)
                     VALUES (10, NULL, '2026-01-10', 'Acme Corp', 'Junior IT Support', '—', 'Applied', 'SEEK', '', '', '—', '—', '2026-01-10T00:00:00Z', '2026-01-10T00:00:00Z')",
                    [],
                )
                .unwrap();
        }

        let result = repo
            .apply_email_sync(
                &[EmailSyncUpdateInput {
                    existing_id: 10,
                    from_status: "Applied".to_string(),
                    to_status: "Rejected".to_string(),
                    event_date: "2026-01-20".to_string(),
                    sources: vec!["stalwart".to_string()],
                    subject: "Update on your application".to_string(),
                }],
                &[EmailSyncInsertInput {
                    date: "2026-01-22".to_string(),
                    company: "Beta Tech".to_string(),
                    role: "Systems Administrator".to_string(),
                    status: "Applied".to_string(),
                    via: "Direct".to_string(),
                    sources: vec!["gmail".to_string()],
                    subject: "Thank you for applying".to_string(),
                }],
            )
            .expect("apply_email_sync");

        assert_eq!(result.applied_updates, 1);
        assert_eq!(result.applied_inserts, 1);
        assert_eq!(result.updated_ids, vec![10]);
        assert_eq!(result.inserted_ids.len(), 1);

        let guard = repo.conn.lock().unwrap();
        let updated_status: String = guard
            .query_row("SELECT status FROM applications WHERE id = 10", [], |r| r.get(0))
            .unwrap();
        assert_eq!(updated_status, "Rejected");

        let inserted_company: String = guard
            .query_row(
                "SELECT company FROM applications WHERE id = ?1",
                params![result.inserted_ids[0]],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(inserted_company, "Beta Tech");

        let event_count: i64 = guard
            .query_row(
                "SELECT COUNT(*) FROM status_events WHERE source = 'email-sync'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(event_count, 2);

        drop(guard);
        drop(repo);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn update_application_status_persists_and_logs_event() {
        let path = temp_db_path("status-update");
        let repo = WorkbenchRepository::open(&path).expect("open temp db");

        {
            let guard = repo.conn.lock().unwrap();
            guard
                .execute(
                    "INSERT INTO applications (id, job_id, applied_date, company, role, score_label, status, via, url, notes, pdf_status, report_ref, created_at, updated_at)
                     VALUES (55, NULL, '2026-07-03', 'TAFE NSW', 'Business Systems Support Helpdesk Officer', '—', 'Interview', 'SEEK', '', '', '—', '—', '2026-07-03T00:00:00Z', '2026-07-03T00:00:00Z')",
                    [],
                )
                .unwrap();
        }

        let missing = repo
            .update_application_status(9999, "Rejected", None)
            .expect("missing id");
        assert!(missing.is_none());

        let updated = repo
            .update_application_status(55, "Rejected after interview", Some("Final round outcome"))
            .expect("update id 55")
            .expect("should exist");
        assert_eq!(updated.id, 55);
        assert_eq!(updated.from_status, "Interview");
        assert_eq!(updated.to_status, "Rejected after interview");

        let guard = repo.conn.lock().unwrap();
        let status: String = guard
            .query_row("SELECT status FROM applications WHERE id = 55", [], |r| r.get(0))
            .unwrap();
        assert_eq!(status, "Rejected after interview");

        let (ev_from, ev_to, ev_src): (String, String, String) = guard
            .query_row(
                "SELECT from_status, to_status, source FROM status_events WHERE application_id = 55",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(ev_from, "Interview");
        assert_eq!(ev_to, "Rejected after interview");
        assert_eq!(ev_src, "manual-ui");

        drop(guard);
        drop(repo);
        let _ = std::fs::remove_file(path);
    }
}
