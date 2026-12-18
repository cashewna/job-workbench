use crate::config::WorkbenchConfig;
use crate::db::{
    AddJobInputPayload, CreateApplicationInput, EmailSyncInsertInput, EmailSyncUpdateInput,
    EvidenceRecord, WorkbenchRepository,
};
use crate::domain::exporters::{to_jobs_csv, to_tracker_markdown};
use crate::domain::profile::{ProfileOverrides, ReportPreset};
use crate::domain::triage::classify_and_score_with_profile;
use crate::domain::types::{CatalogCounts, CatalogJob, JdIntel, JobInput, TriageStatus};
use crate::domain::typst_builder::{MAX_WORKFORCE_BYTES, default_month_period};
use crate::domain::url::{normalize_seek_url, validate_http_url};
use crate::error::ApiError;
use crate::services::prune::{PruneRequest, PruneResponse, prune_stale_jobs};
use crate::services::seek::{ScrapeFetchError, fetch_seek_search_items, lookup_job_metadata};
use crate::services::typst::compile_effort_pdf;
use axum::{
    Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, Multipart, Path as AxumPath, Query, State},
    http::{HeaderValue, Method, StatusCode, header},
    response::Response,
    routing::{get, patch, post, put},
};
use chrono::{DateTime, Utc};
use regex::Regex;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{
    Arc, LazyLock, RwLock,
    atomic::{AtomicBool, Ordering},
};
use tower_http::cors::{AllowOrigin, CorsLayer};

static ISO_DATE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d{4}-\d{2}-\d{2}$").unwrap());
static EFFORT_PDF_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^job-search-effort-[a-zA-Z0-9._-]+\.pdf$").unwrap());
static SLUG_NON_ALNUM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^a-z0-9]+").unwrap());
static LOCAL_ORIGIN_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^https?://(?:localhost|127\.0\.0\.1)(?::\d+)?$").unwrap());

#[derive(Clone)]
pub struct AppState {
    pub repo: Arc<WorkbenchRepository>,
    pub config: Arc<WorkbenchConfig>,
    pub http: Client,
    pub scrape_running: Arc<AtomicBool>,
    pub prune_running: Arc<AtomicBool>,
    pub overrides_cache: Arc<RwLock<Option<ProfileOverrides>>>,
}

struct ScrapeFlagReset(Arc<AtomicBool>);
impl Drop for ScrapeFlagReset {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ResumeMeta {
    key: String,
    file: String,
    subtitle: String,
    href: String,
    exists: bool,
    updated_at: Option<String>,
    size_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JobsCatalogResponse {
    generated_at: String,
    counts: CatalogCounts,
    jobs: Vec<CatalogJob>,
    month_applied: usize,
    resumes: Vec<ResumeMeta>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct JobsQuery {
    sector: Option<String>,
    hills: Option<String>,
    metro_cbd: Option<String>,
    fresh: Option<String>,
    urgent: Option<String>,
    triage: Option<String>,
    portal: Option<String>,
    search: Option<String>,
    sort: Option<String>,
    offset: Option<String>,
    limit: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EffortQuery {
    from: Option<String>,
    to: Option<String>,
}

fn parse_bool_param(val: Option<&str>) -> Option<bool> {
    match val {
        None | Some("") => None,
        Some("true" | "1") => Some(true),
        Some("false" | "0") => Some(false),
        _ => None,
    }
}

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn encode_uri_component(s: &str) -> String {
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

fn mime_for_ext(ext: &str) -> &'static str {
    match ext {
        ".pdf" => "application/pdf",
        ".png" => "image/png",
        ".jpg" | ".jpeg" => "image/jpeg",
        ".docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".doc" => "application/msword",
        ".rtf" => "application/rtf",
        _ => "application/octet-stream",
    }
}

fn is_allowed_evidence_ext(ext: &str) -> bool {
    matches!(ext, ".pdf" | ".docx" | ".rtf" | ".jpg" | ".jpeg" | ".png" | ".doc")
}

fn extract_lowercase_ext(filename: &str) -> Option<String> {
    let idx = filename.rfind('.')?;
    if idx == 0 && filename.matches('.').count() == 1 {
        return Some(filename.to_lowercase());
    }
    Some(filename[idx..].to_lowercase())
}

fn sanitize_evidence_ext_and_slug(raw_filename: &str) -> Result<(String, String), ApiError> {
    let trimmed = raw_filename.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.contains('\0')
    {
        return Err(ApiError::bad_request("INVALID_FILENAME", "Invalid evidence filename"));
    }
    let ext = extract_lowercase_ext(trimmed).unwrap_or_default();
    if !is_allowed_evidence_ext(&ext) {
        let label = if ext.is_empty() { "(none)" } else { &ext };
        return Err(ApiError::bad_request(
            "UNSUPPORTED_FILE_TYPE",
            format!("Unsupported evidence extension: {label}"),
        ));
    }
    let base = &trimmed[..trimmed.len() - ext.len()];
    let lower_base = base.to_lowercase();
    let slug_raw = SLUG_NON_ALNUM.replace_all(&lower_base, "-");
    let slug = slug_raw.trim_matches('-').to_string();
    Ok((
        ext,
        if slug.is_empty() {
            "evidence".to_string()
        } else {
            slug
        },
    ))
}

fn validate_evidence_download_filename(filename: &str) -> Result<String, ApiError> {
    let trimmed = filename.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.contains('\0')
    {
        return Err(ApiError::bad_request("INVALID_FILENAME", "Invalid evidence filename"));
    }
    let ext = extract_lowercase_ext(trimmed).unwrap_or_default();
    if !is_allowed_evidence_ext(&ext) {
        return Err(ApiError::bad_request(
            "UNSUPPORTED_FILE_TYPE",
            "Disallowed evidence file extension",
        ));
    }
    Ok(ext)
}

fn resolve_resume_file(cfg: &WorkbenchConfig, filename: &str) -> Option<PathBuf> {
    if !cfg.profile.resumes.iter().any(|r| r.file == filename) {
        return None;
    }
    if let Some(ref prof_dir) = cfg.profile_dir {
        let p_resumes = prof_dir.join("resumes");
        let p_file = p_resumes.join(filename);
        if p_file.is_file() {
            return Some(p_file);
        }
    }
    let d_file = cfg.data_dir.join("resumes").join(filename);
    if d_file.is_file() {
        return Some(d_file);
    }
    None
}

fn list_resume_meta(cfg: &WorkbenchConfig) -> Vec<ResumeMeta> {
    cfg.profile
        .resumes
        .iter()
        .map(|r| {
            if let Some(file_path) = resolve_resume_file(cfg, &r.file)
                && let Ok(meta) = fs::metadata(&file_path)
                && meta.is_file()
            {
                let updated_at = meta
                    .modified()
                    .ok()
                    .map(|st| DateTime::<Utc>::from(st).to_rfc3339_opts(chrono::SecondsFormat::Millis, true));
                return ResumeMeta {
                    key: r.key.clone(),
                    file: r.file.clone(),
                    subtitle: r.subtitle.clone(),
                    href: format!("/api/resumes/{}", r.file),
                    exists: true,
                    updated_at,
                    size_bytes: meta.len(),
                };
            }
            ResumeMeta {
                key: r.key.clone(),
                file: r.file.clone(),
                subtitle: r.subtitle.clone(),
                href: format!("/api/resumes/{}", r.file),
                exists: false,
                updated_at: None,
                size_bytes: 0,
            }
        })
        .collect()
}

fn sort_jobs(jobs: &mut [CatalogJob], sort_by: &str) {
    match sort_by {
        "fit" => jobs.sort_by(|a, b| {
            b.fit_score
                .total_cmp(&a.fit_score)
                .then_with(|| b.rating.total_cmp(&a.rating))
                .then_with(|| b.loc_score.total_cmp(&a.loc_score))
        }),
        "loc" => jobs.sort_by(|a, b| {
            b.loc_score
                .total_cmp(&a.loc_score)
                .then_with(|| b.rating.total_cmp(&a.rating))
                .then_with(|| b.fit_score.total_cmp(&a.fit_score))
        }),
        "closes" => jobs.sort_by(|a, b| {
            let ac = if a.closes.is_empty() { "9999-12-31" } else { &a.closes };
            let bc = if b.closes.is_empty() { "9999-12-31" } else { &b.closes };
            ac.cmp(bc).then_with(|| b.rating.total_cmp(&a.rating))
        }),
        "posted" => jobs.sort_by(|a, b| {
            if a.posted != b.posted {
                b.posted.cmp(&a.posted)
            } else {
                b.rating.total_cmp(&a.rating)
            }
        }),
        _ => {}
    }
}

pub fn build_router(state: AppState) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(|origin: &HeaderValue, _| {
            origin
                .to_str()
                .ok()
                .is_some_and(|s| LOCAL_ORIGIN_RE.is_match(s))
        }))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION]);

    let has_static = state.config.static_dir.is_some();
    let router = Router::new()
        .route("/health/live", get(health_live))
        .route("/health/ready", get(health_ready))
        .route("/api/profile", get(get_profile))
        .route("/api/profile/settings", put(put_profile_settings))
        .route("/api/jobs", get(get_jobs))
        .route("/api/jobs/score", post(post_jobs_score))
        .route("/api/jobs/lookup", post(post_jobs_lookup))
        .route("/api/jobs/add", post(post_jobs_add))
        .route("/api/jobs/scrape", post(post_jobs_scrape))
        .route("/api/jobs/prune-stale", post(post_jobs_prune_stale))
        .route("/api/jobs/{id}/triage", patch(patch_job_triage))
        .route("/api/jobs/{id}/intel", put(put_job_intel))
        .route("/api/state", get(get_state).post(post_state))
        .route("/api/apply", post(post_apply))
        .route("/api/applications/{id}/status", patch(patch_application_status))
        .route("/api/applications/{id}/evidence", post(post_application_evidence))
        .route(
            "/api/applications/{id}/evidence/{filename}",
            get(get_application_evidence),
        )
        .route("/api/effort", get(get_effort))
        .route("/api/sync/emails/preview", post(post_sync_emails_preview))
        .route("/api/sync/emails/apply", post(post_sync_emails_apply))
        .route("/api/effort-pdf", post(post_effort_pdf))
        .route("/api/effort-pdf/{filename}", get(get_effort_pdf))
        .route("/api/resumes/{filename}", get(get_resume))
        .route("/api/export/tracker.md", get(get_export_tracker_md))
        .route("/api/export/jobs.csv", get(get_export_jobs_csv));

    let router = if has_static {
        router.fallback(serve_static_fallback)
    } else {
        router
    };

    router
        .layer(DefaultBodyLimit::max(16 * 1024 * 1024))
        .layer(cors)
        .with_state(state)
}

async fn serve_static_fallback(State(state): State<AppState>, uri: axum::http::Uri) -> Response {
    let raw_path = uri.path();
    if raw_path == "/api"
        || raw_path.starts_with("/api/")
        || raw_path == "/health"
        || raw_path.starts_with("/health/")
    {
        return json_not_found();
    }

    let Some(static_dir) = &state.config.static_dir else {
        return json_not_found();
    };
    let Ok(canonical_root) = fs::canonicalize(static_dir) else {
        return json_not_found();
    };

    let trimmed = raw_path.trim_start_matches('/');
    if trimmed.contains("..") || trimmed.contains('\\') || trimmed.contains('\0') {
        return json_not_found();
    }

    let rel = if trimmed.is_empty() {
        "index.html"
    } else {
        trimmed
    };

    let candidate = canonical_root.join(rel);
    if let Ok(canonical_file) = fs::canonicalize(&candidate)
        && canonical_file.starts_with(&canonical_root)
        && canonical_file.is_file()
    {
        return serve_static_file(&canonical_file, rel);
    }

    // SPA fallback for extensionless client-side routes
    let last_segment = rel.rsplit('/').next().unwrap_or(rel);
    if !last_segment.contains('.') {
        let index_path = canonical_root.join("index.html");
        if let Ok(canonical_index) = fs::canonicalize(&index_path)
            && canonical_index.starts_with(&canonical_root)
            && canonical_index.is_file()
        {
            return serve_static_file(&canonical_index, "index.html");
        }
    }

    json_not_found()
}

fn json_not_found() -> Response {
    let body = serde_json::json!({
        "error": "NOT_FOUND",
        "message": "Route not found"
    })
    .to_string();
    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body))
        .unwrap()
}

fn serve_static_file(path: &Path, rel: &str) -> Response {
    let Ok(bytes) = fs::read(path) else {
        return json_not_found();
    };
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let content_type = match ext.as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "json" => "application/json; charset=utf-8",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "wasm" => "application/wasm",
        "map" => "application/json",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    };

    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type);

    if rel.starts_with("assets/") {
        builder = builder.header(header::CACHE_CONTROL, "public, max-age=31536000, immutable");
    } else if ext == "html" {
        builder = builder.header(header::CACHE_CONTROL, "no-cache");
    }

    builder.body(Body::from(bytes)).unwrap()
}

async fn run_blocking<T, F>(f: F) -> Result<T, ApiError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    let inner = tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Blocking task panicked: {e}")))?;
    inner.map_err(|e| ApiError::internal("INTERNAL_ERROR", e))
}

async fn health_live() -> Json<Value> {
    Json(json!({ "status": "UP" }))
}

async fn health_ready(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let repo = state.repo.clone();
    let res = tokio::task::spawn_blocking(move || repo.ping())
        .await
        .map_err(|e| ApiError::service_unavailable("DB_NOT_READY", format!("Task join error: {e}")))?;
    if let Err(msg) = res {
        return Err(ApiError::service_unavailable("DB_NOT_READY", msg));
    }
    Ok(Json(json!({
        "status": "UP",
        "db": "ok",
        "runtime": state.config.runtime_name,
    })))
}

async fn get_jobs(
    State(state): State<AppState>,
    Query(query): Query<JobsQuery>,
) -> Result<Json<JobsCatalogResponse>, ApiError> {
    let today_iso = state.config.effective_today_iso(None);
    let repo = state.repo.clone();

    let (counts, jobs, month_applied) =
        run_blocking(move || repo.load_active_catalog(&today_iso)).await?;

    let hills = parse_bool_param(query.hills.as_deref());
    let metro_cbd = parse_bool_param(query.metro_cbd.as_deref());
    let fresh = parse_bool_param(query.fresh.as_deref());
    let urgent = parse_bool_param(query.urgent.as_deref());
    let sector = query.sector.as_deref().filter(|s| !s.is_empty());
    let triage = query.triage.as_deref().filter(|s| !s.is_empty());
    let portal_lower = query
        .portal
        .as_deref()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_lowercase());
    let search_lower = query
        .search
        .as_deref()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());
    let sort_by = query.sort.as_deref().unwrap_or("rating");
    let offset = query
        .offset
        .as_deref()
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(0);
    let limit_param = query
        .limit
        .as_deref()
        .and_then(|s| s.parse::<usize>().ok());

    let mut filtered: Vec<CatalogJob> = jobs
        .into_iter()
        .filter(|j| {
            if let Some(sec) = sector
                && j.sector.as_str() != sec
            {
                return false;
            }
            if let Some(h) = hills
                && j.hills != h
            {
                return false;
            }
            if let Some(m) = metro_cbd
                && j.metro_cbd != m
            {
                return false;
            }
            if let Some(f) = fresh
                && j.fresh != f
            {
                return false;
            }
            if let Some(u) = urgent
                && j.urgent != u
            {
                return false;
            }
            if let Some(tr) = triage
                && j.triage_status.as_str() != tr
            {
                return false;
            }
            if let Some(ref p_low) = portal_lower
                && !j.links.iter().any(|l| l.portal.to_lowercase() == *p_low)
            {
                return false;
            }
            if let Some(ref q_low) = search_lower {
                let hay = format!("{} {} {} {}", j.company, j.role, j.location, j.note).to_lowercase();
                if !hay.contains(q_low) {
                    return false;
                }
            }
            true
        })
        .collect();

    sort_jobs(&mut filtered, sort_by);
    let effective_limit = match limit_param {
        Some(l) if l >= 1 => l.min(5000),
        _ => filtered.len(),
    };
    let end = offset.saturating_add(effective_limit).min(filtered.len());
    let sliced = if offset < filtered.len() {
        filtered[offset..end].to_vec()
    } else {
        Vec::new()
    };

    Ok(Json(JobsCatalogResponse {
        generated_at: now_iso(),
        counts,
        jobs: sliced,
        month_applied,
        resumes: list_resume_meta(&state.config),
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScoreRequestBody {
    today_iso: Option<String>,
    jobs: Option<Vec<Value>>,
}

async fn post_jobs_score(
    State(state): State<AppState>,
    body_bytes: axum::body::Bytes,
) -> Result<Json<Value>, ApiError> {
    let body: ScoreRequestBody = serde_json::from_slice(&body_bytes)
        .map_err(|_| ApiError::bad_request("INVALID_SCORE_REQUEST", "Body must contain a jobs array"))?;
    let Some(items) = body.jobs else {
        return Err(ApiError::bad_request(
            "INVALID_SCORE_REQUEST",
            "Body must contain a jobs array",
        ));
    };
    let today_iso = state.config.effective_today_iso(body.today_iso.as_deref());

    let mut scored = Vec::with_capacity(items.len());
    for raw in items {
        let Some(obj) = raw.as_object() else {
            return Err(ApiError::bad_request(
                "INVALID_SCORE_REQUEST",
                "Each job item requires url, company, and role",
            ));
        };
        let url = obj.get("url").and_then(val_to_nonempty_str);
        let company = obj.get("company").and_then(val_to_nonempty_str);
        let role = obj.get("role").and_then(val_to_nonempty_str);
        let (Some(url), Some(company), Some(role)) = (url, company, role) else {
            return Err(ApiError::bad_request(
                "INVALID_SCORE_REQUEST",
                "Each job item requires url, company, and role",
            ));
        };

        let input = JobInput {
            raw_url: None,
            url,
            portal: Some(
                obj.get("portal")
                    .and_then(val_to_nonempty_str)
                    .unwrap_or_else(|| "Other".to_string()),
            ),
            link_label: None,
            seek_id: obj.get("seekId").and_then(val_to_nonempty_str),
            company,
            role,
            location: Some(
                obj.get("location")
                    .and_then(val_to_nonempty_str)
                    .unwrap_or_else(|| state.config.profile.location.default_location.clone()),
            ),
            work_type: Some(
                obj.get("workType")
                    .and_then(val_to_nonempty_str)
                    .unwrap_or_else(|| "Not specified".to_string()),
            ),
            posted: Some(
                obj.get("posted")
                    .and_then(val_to_nonempty_str)
                    .unwrap_or_default(),
            ),
            closes: Some(
                obj.get("closes")
                    .and_then(val_to_nonempty_str)
                    .unwrap_or_default(),
            ),
            raw_meta: Some(
                obj.get("rawMeta")
                    .and_then(val_to_nonempty_str)
                    .unwrap_or_default(),
            ),
            triage_status: None,
        };
        let intel = obj
            .get("intel")
            .filter(|v| !v.is_null())
            .and_then(|v| serde_json::from_value::<JdIntel>(v.clone()).ok());
        scored.push(classify_and_score_with_profile(
            &input,
            Some(&today_iso),
            intel.as_ref(),
            &state.config.profile,
        ));
    }

    Ok(Json(json!({ "scored": scored })))
}

fn val_to_nonempty_str(v: &Value) -> Option<String> {
    match v {
        Value::Null => None,
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::String(_) => None,
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(true) => Some("true".to_string()),
        Value::Bool(false) => None,
        other => Some(other.to_string()),
    }
}

fn val_to_trimmed_string(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(other) => other.to_string().trim().to_string(),
    }
}

async fn post_jobs_lookup(
    State(state): State<AppState>,
    body_bytes: axum::body::Bytes,
) -> Result<Json<crate::services::seek::LookupResponsePayload>, ApiError> {
    let body: Value = serde_json::from_slice(&body_bytes).unwrap_or(Value::Null);
    let raw_url = body.get("url").and_then(|v| v.as_str()).unwrap_or("");
    if let Err(msg) = validate_http_url(raw_url) {
        return Err(ApiError::bad_request("INVALID_URL", msg));
    }
    let result = lookup_job_metadata(&state.http, raw_url, &state.config.seek_base_url).await;
    Ok(Json(result))
}

async fn post_jobs_add(
    State(state): State<AppState>,
    body_bytes: axum::body::Bytes,
) -> Result<(StatusCode, Json<CatalogJob>), ApiError> {
    let body: Value = serde_json::from_slice(&body_bytes).unwrap_or(Value::Null);
    let raw_url = val_to_trimmed_string(body.get("url"));
    let company = val_to_trimmed_string(body.get("company"));
    let role = val_to_trimmed_string(body.get("role"));

    if raw_url.is_empty() || company.is_empty() || role.is_empty() {
        return Err(ApiError::bad_request(
            "MISSING_FIELDS",
            "url, company, and role are required",
        ));
    }
    if let Err(msg) = validate_http_url(&raw_url) {
        return Err(ApiError::bad_request("INVALID_URL", msg));
    }

    let norm = normalize_seek_url(&raw_url);
    let repo = state.repo.clone();
    let norm_url = norm.url.clone();
    let norm_portal = norm.portal.clone();
    let norm_seek_id = norm.seek_id.clone();

    let dup_id =
        run_blocking(move || repo.find_duplicate_job_id(&norm_url, &norm_portal, norm_seek_id.as_deref()))
            .await?;
    if let Some(existing_id) = dup_id {
        return Err(ApiError::conflict_duplicate(
            existing_id.clone(),
            format!("Job already exists in workbench ({existing_id})"),
        ));
    }

    let loc_val = val_to_trimmed_string(body.get("location"));
    let wt_val = val_to_trimmed_string(body.get("workType"));
    let intel = body
        .get("intel")
        .filter(|v| !v.is_null())
        .and_then(|v| serde_json::from_value::<JdIntel>(v.clone()).ok());

    let payload = AddJobInputPayload {
        url: raw_url,
        canonical_url: norm.url,
        portal: norm.portal,
        link_label: norm.label,
        external_id: norm.seek_id,
        company,
        role,
        location: if loc_val.is_empty() {
            state.config.profile.location.default_location.clone()
        } else {
            loc_val
        },
        work_type: if wt_val.is_empty() {
            "Not specified".to_string()
        } else {
            wt_val
        },
        posted_date: val_to_trimmed_string(body.get("postedDate")),
        closes_date: val_to_trimmed_string(body.get("closesDate")),
        raw_meta: val_to_trimmed_string(body.get("rawMeta")),
        intel,
    };

    let today_iso = state.config.effective_today_iso(None);
    let repo2 = state.repo.clone();
    let created = run_blocking(move || repo2.insert_job(&payload, &today_iso)).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn post_jobs_scrape(
    State(state): State<AppState>,
    body_bytes: axum::body::Bytes,
) -> Result<Json<crate::db::ScrapeRunRow>, ApiError> {
    if state
        .scrape_running
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(ApiError::conflict(
            "SCRAPE_IN_PROGRESS",
            "Scrape already in progress",
        ));
    }
    let _reset_guard = ScrapeFlagReset(state.scrape_running.clone());

    let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
    let since_days_raw = body
        .get("sinceDays")
        .and_then(|v| v.as_i64())
        .unwrap_or(14);
    let since_days = since_days_raw.clamp(1, 90);
    let dry_run = body
        .get("dryRun")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let portal = body
        .get("company")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("SEEK")
        .to_string();

    let repo = state.repo.clone();
    let portal_clone = portal.clone();
    let run = run_blocking(move || repo.create_scrape_run(&portal_clone, since_days, dry_run)).await?;
    let run_id = run.run_id;

    match fetch_seek_search_items(&state.http, &state.config.seek_base_url, since_days).await {
        Ok(items) => {
            let today_iso = state.config.effective_today_iso(None);
            let repo2 = state.repo.clone();
            let res = run_blocking(move || {
                let (fetched, added, dup) = repo2.apply_scrape_items(&items, dry_run, &today_iso)?;
                repo2.finish_scrape_run(run_id, "succeeded", fetched, added, dup, "")
            })
            .await?;
            Ok(Json(res))
        }
        Err(ScrapeFetchError::Timeout(msg)) => {
            let repo2 = state.repo.clone();
            let msg_clone = msg.clone();
            let _ = run_blocking(move || {
                repo2.finish_scrape_run(run_id, "timeout", 0, 0, 0, &msg_clone)
            })
            .await;
            Err(ApiError::gateway_timeout("UPSTREAM_TIMEOUT", msg))
        }
        Err(ScrapeFetchError::Other(msg)) => {
            let repo2 = state.repo.clone();
            let msg_clone = msg.clone();
            let _ = run_blocking(move || {
                repo2.finish_scrape_run(run_id, "failed", 0, 0, 0, &msg_clone)
            })
            .await;
            Err(ApiError::internal("SCRAPE_FAILED", msg))
        }
    }
}

async fn post_jobs_prune_stale(
    State(state): State<AppState>,
    body_bytes: axum::body::Bytes,
) -> Result<Json<PruneResponse>, ApiError> {
    if state
        .prune_running
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(ApiError::conflict(
            "PRUNE_IN_PROGRESS",
            "Stale job prune already in progress",
        ));
    }
    let _reset_guard = ScrapeFlagReset(state.prune_running.clone());

    let req: PruneRequest = if body_bytes.is_empty() {
        PruneRequest::default()
    } else {
        serde_json::from_slice(&body_bytes)
            .map_err(|e| ApiError::bad_request("INVALID_JSON", format!("Invalid JSON body: {e}")))?
    };

    let today_iso = state.config.effective_today_iso(None);
    let res = prune_stale_jobs(
        state.repo.clone(),
        state.http.clone(),
        today_iso,
        req,
    )
    .await
    .map_err(|e| ApiError::internal("PRUNE_FAILED", e))?;

    Ok(Json(res))
}

async fn patch_job_triage(
    State(state): State<AppState>,
    AxumPath(job_id): AxumPath<String>,
    body_bytes: axum::body::Bytes,
) -> Result<Json<Value>, ApiError> {
    let body: Value = serde_json::from_slice(&body_bytes).unwrap_or(Value::Null);
    let status_str = body
        .get("triageStatus")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let Some(status) = TriageStatus::parse(status_str) else {
        return Err(ApiError::bad_request(
            "INVALID_TRIAGE_STATUS",
            "triageStatus must be Todo, Saved, or Skip",
        ));
    };

    let repo = state.repo.clone();
    let jid = job_id.clone();
    let updated = run_blocking(move || repo.update_triage(&jid, status)).await?;
    let Some((id, st, updated_at)) = updated else {
        return Err(ApiError::not_found(
            "JOB_NOT_FOUND",
            format!("Job not found: {job_id}"),
        ));
    };
    Ok(Json(json!({
        "id": id,
        "triageStatus": st,
        "updatedAt": updated_at,
    })))
}

async fn get_state(State(state): State<AppState>) -> Result<Json<HashMap<String, TriageStatus>>, ApiError> {
    let repo = state.repo.clone();
    let map = run_blocking(move || repo.get_non_todo_states()).await?;
    Ok(Json(map))
}

async fn post_state(
    State(state): State<AppState>,
    body_bytes: axum::body::Bytes,
) -> Result<Json<Value>, ApiError> {
    let body: Value = serde_json::from_slice(&body_bytes).map_err(|_| {
        ApiError::bad_request("INVALID_STATE_PAYLOAD", "Request body must be JSON object")
    })?;
    let Some(obj) = body.as_object() else {
        return Err(ApiError::bad_request(
            "INVALID_STATE_PAYLOAD",
            "Request body must be JSON object",
        ));
    };

    let mut to_update: HashMap<String, TriageStatus> = HashMap::new();
    if let (Some(Value::String(id)), Some(Value::String(st_str))) = (obj.get("id"), obj.get("status"))
    {
        let Some(st) = TriageStatus::parse(st_str) else {
            return Err(ApiError::bad_request(
                "INVALID_TRIAGE_STATUS",
                format!("Invalid triage status: {st_str}"),
            ));
        };
        to_update.insert(id.clone(), st);
    } else {
        let source_map = obj
            .get("statuses")
            .and_then(|v| v.as_object())
            .unwrap_or(obj);
        for (k, v) in source_map {
            let Some(st_str) = v.as_str() else {
                return Err(ApiError::bad_request(
                    "INVALID_TRIAGE_STATUS",
                    format!("Invalid triage status for {k}"),
                ));
            };
            let Some(st) = TriageStatus::parse(st_str) else {
                return Err(ApiError::bad_request(
                    "INVALID_TRIAGE_STATUS",
                    format!("Invalid triage status for {k}"),
                ));
            };
            to_update.insert(k.clone(), st);
        }
    }

    let repo = state.repo.clone();
    let updated = run_blocking(move || repo.update_states_batch(&to_update)).await?;
    Ok(Json(json!({ "updated": updated })))
}

async fn put_job_intel(
    State(state): State<AppState>,
    AxumPath(job_id): AxumPath<String>,
    body_bytes: axum::body::Bytes,
) -> Result<Json<CatalogJob>, ApiError> {
    let body: Value = serde_json::from_slice(&body_bytes).map_err(|_| {
        ApiError::bad_request("INVALID_INTEL_PAYLOAD", "Request body must be JSON object")
    })?;
    let Some(obj) = body.as_object() else {
        return Err(ApiError::bad_request(
            "INVALID_INTEL_PAYLOAD",
            "Request body must be JSON object",
        ));
    };

    let bullet_points = obj.get("bulletPoints").and_then(|v| v.as_array()).map(|arr| {
        arr.iter()
            .map(|x| match x {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            })
            .collect::<Vec<String>>()
    });

    let intel = JdIntel {
        salary_label: Some(val_to_trimmed_string(obj.get("salaryLabel"))),
        teaser: Some(val_to_trimmed_string(obj.get("teaser"))),
        bullet_points: Some(bullet_points.unwrap_or_default()),
        criteria: None,
        classification: Some(val_to_trimmed_string(obj.get("classification"))),
        subclassification: Some(val_to_trimmed_string(obj.get("subclassification"))),
        work_arrangement: Some(val_to_trimmed_string(obj.get("workArrangement"))),
        location_label: Some(val_to_trimmed_string(obj.get("locationLabel"))),
        resolved_location: obj
            .get("resolvedLocOvr")
            .and_then(|v| if v.is_null() { None } else { Some(val_to_trimmed_string(Some(v))) }),
        fit_score: obj.get("fitScoreOvr").and_then(|v| v.as_f64()),
        oferta_score: obj.get("ofertaScore").and_then(|v| v.as_f64()),
        jd_summary: Some(val_to_trimmed_string(obj.get("jdSummary"))),
        closed: Some(obj.get("closed").and_then(|v| v.as_bool()).unwrap_or(false)),
        licence_risk: obj.get("licenceRiskOvr").and_then(|v| v.as_bool()),
        source: Some(
            obj.get("source")
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "workbench".to_string()),
        ),
    };

    let today_iso = state.config.effective_today_iso(None);
    let repo = state.repo.clone();
    let jid = job_id.clone();
    let updated = run_blocking(move || repo.upsert_intel(&jid, &intel, &today_iso)).await?;
    updated.map(Json).ok_or_else(|| {
        ApiError::not_found("JOB_NOT_FOUND", format!("Job not found: {job_id}"))
    })
}

struct PreparedEvidence {
    ext: String,
    slug: String,
    bytes: Vec<u8>,
    sha256: String,
    mime_type: String,
}

fn prepare_evidence_items(raw_files: Vec<(String, Option<String>, Vec<u8>)>) -> Result<Vec<PreparedEvidence>, ApiError> {
    if raw_files.is_empty() {
        return Err(ApiError::bad_request(
            "EMPTY_UPLOAD",
            "At least one evidence file is required",
        ));
    }
    let mut prepared = Vec::with_capacity(raw_files.len());
    for (filename, content_type, bytes) in raw_files {
        if bytes.len() > MAX_WORKFORCE_BYTES {
            return Err(ApiError::payload_too_large(
                "FILE_TOO_LARGE",
                format!("Evidence file exceeds 3 MiB limit ({} bytes)", bytes.len()),
            ));
        }
        let (ext, slug) = sanitize_evidence_ext_and_slug(&filename)?;
        if bytes.is_empty() {
            return Err(ApiError::bad_request(
                "EMPTY_FILE",
                format!("Evidence file \"{filename}\" is empty"),
            ));
        }
        let mut hasher = Sha256::new();
        hasher.update(&bytes);
        let sha256 = hex::encode(hasher.finalize());
        let mime_type = content_type
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| mime_for_ext(&ext).to_string());
        prepared.push(PreparedEvidence {
            ext,
            slug,
            bytes,
            sha256,
            mime_type,
        });
    }
    Ok(prepared)
}

fn persist_evidence_items(
    repo: &WorkbenchRepository,
    data_dir: &Path,
    app_id: i64,
    prepared: Vec<PreparedEvidence>,
) -> Result<Vec<EvidenceRecord>, ApiError> {
    let app_ev_dir = data_dir.join("evidence").join(app_id.to_string());
    fs::create_dir_all(&app_ev_dir)
        .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Failed creating evidence dir: {e}")))?;

    let mut seq = repo
        .count_evidence_for_app(app_id)
        .map_err(|e| ApiError::internal("INTERNAL_ERROR", e))?;
    let mut saved = Vec::with_capacity(prepared.len());

    for item in prepared {
        seq += 1;
        let mut candidate = format!("{:02}-{}{}", seq, item.slug, item.ext);
        loop {
            let exists_db = repo
                .evidence_filename_exists(app_id, &candidate)
                .map_err(|e| ApiError::internal("INTERNAL_ERROR", e))?;
            let exists_disk = app_ev_dir.join(&candidate).exists();
            if !exists_db && !exists_disk {
                break;
            }
            seq += 1;
            candidate = format!("{:02}-{}{}", seq, item.slug, item.ext);
        }
        let dest_path = app_ev_dir.join(&candidate);
        fs::write(&dest_path, &item.bytes)
            .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Failed writing evidence file: {e}")))?;

        let rec = repo
            .insert_evidence_file(
                app_id,
                &candidate,
                &format!("{app_id}/{candidate}"),
                &item.mime_type,
                item.bytes.len() as i64,
                &item.sha256,
            )
            .map_err(|e| ApiError::internal("INTERNAL_ERROR", e))?;
        saved.push(rec);
    }
    Ok(saved)
}

async fn post_apply(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<crate::db::ApplicationRecord>), ApiError> {
    let mut fields: HashMap<String, String> = HashMap::new();
    let mut raw_evidence: Vec<(String, Option<String>, Vec<u8>)> = Vec::new();

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| ApiError::bad_request("INVALID_MULTIPART", format!("Multipart error: {e}")))?
    {
        let name = field.name().unwrap_or("").to_string();
        let file_name = field.file_name().map(str::to_string);
        if name == "evidence"
            && let Some(fname) = file_name
        {
            if fname.is_empty() {
                continue;
            }
            let content_type = field.content_type().map(str::to_string);
            let bytes = field
                .bytes()
                .await
                .map_err(|e| ApiError::bad_request("INVALID_MULTIPART", format!("Upload read error: {e}")))?
                .to_vec();
            raw_evidence.push((fname, content_type, bytes));
        } else {
            let text = field
                .text()
                .await
                .map_err(|e| ApiError::bad_request("INVALID_MULTIPART", format!("Field read error: {e}")))?;
            fields.insert(name, text);
        }
    }

    let company = fields.get("company").map(|s| s.trim()).unwrap_or("").to_string();
    let role = fields.get("role").map(|s| s.trim()).unwrap_or("").to_string();
    let via = fields.get("via").map(|s| s.trim()).unwrap_or("").to_string();
    let applied_date = fields
        .get("appliedDate")
        .map(|s| s.trim())
        .unwrap_or("")
        .to_string();

    if company.is_empty() || role.is_empty() || via.is_empty() || !ISO_DATE_RE.is_match(&applied_date) {
        return Err(ApiError::bad_request(
            "INVALID_APPLICATION",
            "company, role, via, and ISO appliedDate are required",
        ));
    }

    let prepared_evidence = if raw_evidence.is_empty() {
        Vec::new()
    } else {
        prepare_evidence_items(raw_evidence)?
    };

    let job_id = fields
        .get("jobId")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let score_label = fields
        .get("scoreLabel")
        .map(|s| s.trim())
        .unwrap_or("")
        .to_string();
    let status = fields
        .get("status")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("Applied")
        .to_string();
    let url = fields
        .get("url")
        .map(|s| s.trim())
        .unwrap_or("")
        .to_string();
    let notes = fields
        .get("notes")
        .map(|s| s.trim())
        .unwrap_or("")
        .to_string();

    let repo = state.repo.clone();
    let data_dir = state.config.data_dir.clone();

    let created = tokio::task::spawn_blocking(move || -> Result<crate::db::ApplicationRecord, ApiError> {
        let app_id = repo
            .create_application(&CreateApplicationInput {
                job_id: job_id.as_deref(),
                applied_date: &applied_date,
                company: &company,
                role: &role,
                score_label: &score_label,
                status: &status,
                via: &via,
                url: &url,
                notes: &notes,
            })
            .map_err(|e| ApiError::internal("INTERNAL_ERROR", e))?;

        if !prepared_evidence.is_empty() {
            persist_evidence_items(&repo, &data_dir, app_id, prepared_evidence)?;
        }

        repo.get_application_record(app_id)
            .map_err(|e| ApiError::internal("INTERNAL_ERROR", e))?
            .ok_or_else(|| ApiError::internal("INTERNAL_ERROR", "Created application missing"))
    })
    .await
    .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Blocking task panicked: {e}")))??;

    Ok((StatusCode::CREATED, Json(created)))
}

async fn post_application_evidence(
    State(state): State<AppState>,
    AxumPath(id_str): AxumPath<String>,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let app_id: i64 = id_str.parse::<i64>().map_err(|_| {
        ApiError::bad_request("INVALID_APPLICATION_ID", "Application ID must be positive integer")
    })?;
    if app_id < 1 {
        return Err(ApiError::bad_request(
            "INVALID_APPLICATION_ID",
            "Application ID must be positive integer",
        ));
    }

    let repo_check = state.repo.clone();
    let exists = run_blocking(move || repo_check.application_exists(app_id)).await?;
    if !exists {
        return Err(ApiError::not_found(
            "APPLICATION_NOT_FOUND",
            format!("Application not found: {app_id}"),
        ));
    }

    let mut raw_files: Vec<(String, Option<String>, Vec<u8>)> = Vec::new();
    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| ApiError::bad_request("INVALID_MULTIPART", format!("Multipart error: {e}")))?
    {
        let name = field.name().unwrap_or("");
        let file_name = field.file_name().map(str::to_string);
        if name == "files"
            && let Some(fname) = file_name
        {
            if fname.is_empty() {
                continue;
            }
            let content_type = field.content_type().map(str::to_string);
            let bytes = field
                .bytes()
                .await
                .map_err(|e| ApiError::bad_request("INVALID_MULTIPART", format!("Upload read error: {e}")))?
                .to_vec();
            raw_files.push((fname, content_type, bytes));
        }
    }

    let prepared = prepare_evidence_items(raw_files)?;
    let repo = state.repo.clone();
    let data_dir = state.config.data_dir.clone();

    let saved = tokio::task::spawn_blocking(move || persist_evidence_items(&repo, &data_dir, app_id, prepared))
        .await
        .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Blocking task panicked: {e}")))??;

    Ok((
        StatusCode::CREATED,
        Json(json!({
            "applicationId": app_id,
            "files": saved,
        })),
    ))
}

async fn get_application_evidence(
    State(state): State<AppState>,
    AxumPath((id_str, filename)): AxumPath<(String, String)>,
) -> Result<Response, ApiError> {
    let app_id: i64 = id_str
        .parse::<i64>()
        .ok()
        .filter(|&n| n >= 1)
        .ok_or_else(|| ApiError::bad_request("INVALID_APPLICATION_ID", "Invalid application ID"))?;

    let ext = validate_evidence_download_filename(&filename)?;
    let app_dir = state.config.data_dir.join("evidence").join(app_id.to_string());
    let file_path = app_dir.join(&filename);
    if !file_path.exists() || !file_path.is_file() {
        return Err(ApiError::not_found(
            "EVIDENCE_NOT_FOUND",
            "Evidence file not found",
        ));
    }

    let bytes = fs::read(&file_path)
        .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Failed reading evidence file: {e}")))?;

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime_for_ext(&ext))
        .header(
            header::CONTENT_DISPOSITION,
            format!("inline; filename=\"{filename}\""),
        )
        .body(Body::from(bytes))
        .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Response build error: {e}")))
}

fn resolve_effort_window(
    config: &WorkbenchConfig,
    from_param: Option<&str>,
    to_param: Option<&str>,
) -> Result<(String, String, String), ApiError> {
    let today_iso = config.effective_today_iso(None);
    let (def_from, def_to) = default_month_period(&today_iso);
    let from = from_param
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&def_from)
        .to_string();
    let to = to_param
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&def_to)
        .to_string();
    if !ISO_DATE_RE.is_match(&from) || !ISO_DATE_RE.is_match(&to) || from > to {
        return Err(ApiError::bad_request(
            "INVALID_DATE_RANGE",
            "from and to must be valid ISO dates with from <= to",
        ));
    }
    Ok((from, to, today_iso))
}

async fn get_effort(
    State(state): State<AppState>,
    Query(query): Query<EffortQuery>,
) -> Result<Json<Value>, ApiError> {
    let (from, to, today_iso) =
        resolve_effort_window(&state.config, query.from.as_deref(), query.to.as_deref())?;
    let repo = state.repo.clone();
    let report = run_blocking(move || repo.build_effort_report(&from, &to, &today_iso)).await?;

    let rows_json: Vec<Value> = report
        .rows
        .into_iter()
        .map(|r| {
            let ev_state = if r.evidence_files.is_empty() {
                "missing"
            } else {
                "present"
            };
            let ev_links: Vec<Value> = r
                .evidence_files
                .iter()
                .map(|f| {
                    json!({
                        "file": f,
                        "href": format!("/api/applications/{}/evidence/{}", r.num, encode_uri_component(f)),
                    })
                })
                .collect();
            json!({
                "num": r.num,
                "date": r.date,
                "dateBasis": r.date_basis,
                "company": r.company,
                "role": r.role,
                "status": r.status,
                "via": r.via,
                "reference": r.reference,
                "url": r.url,
                "evidence": {
                    "state": ev_state,
                    "files": r.evidence_files,
                },
                "evidenceLinks": ev_links,
            })
        })
        .collect();

    Ok(Json(json!({
        "from": report.from,
        "to": report.to,
        "generatedOn": report.generated_on,
        "total": report.total,
        "withEvidence": report.with_evidence,
        "missingEvidence": report.missing_evidence,
        "rows": rows_json,
    })))
}

async fn effective_profile_overrides(state: &AppState) -> Result<ProfileOverrides, ApiError> {
    if let Ok(guard) = state.overrides_cache.read()
        && let Some(ref cached) = *guard
    {
        return Ok(cached.clone());
    }
    let repo = state.repo.clone();
    let loaded = run_blocking(move || repo.get_profile_overrides()).await?;
    if let Ok(mut guard) = state.overrides_cache.write() {
        *guard = Some(loaded.clone());
    }
    Ok(loaded)
}

fn first_non_empty<'a>(primary: Option<&'a str>, fallback: &'a str) -> String {
    match primary {
        Some(s) if !s.trim().is_empty() => s.trim().to_string(),
        _ => fallback.to_string(),
    }
}

fn norm_nullable_json(v: Option<&Value>) -> Option<String> {
    let s = val_to_trimmed_string(v);
    if s.is_empty() { None } else { Some(s) }
}

fn build_profile_json(state: &AppState, ovr: &ProfileOverrides) -> Value {
    let p = &state.config.profile;
    let eff_name = first_non_empty(ovr.candidate_name.as_deref(), &p.candidate.full_name);
    let base_contact = p.candidate.formatted_contact();
    let eff_contact = first_non_empty(ovr.candidate_contact.as_deref(), &base_contact);
    let eff_short = first_non_empty(ovr.candidate_contact.as_deref(), &p.candidate.short_location);
    let eff_home = first_non_empty(ovr.home_label.as_deref(), &p.location.home_label);
    let eff_metro = first_non_empty(ovr.metro_label.as_deref(), &p.location.metro_label);
    let eff_heading = first_non_empty(ovr.report_heading.as_deref(), &p.report_preset.heading);
    let eff_footer = first_non_empty(ovr.report_footer.as_deref(), &p.report_preset.footer_label);

    json!({
        "profileId": p.profile_id,
        "candidate": {
            "fullName": eff_name,
            "firstName": p.candidate.first_name,
            "lastName": p.candidate.last_name,
            "email": p.candidate.email,
            "phone": p.candidate.phone,
            "location": if eff_contact.is_empty() { p.candidate.location.clone() } else { eff_contact },
            "shortLocation": eff_short,
            "portfolioUrl": p.candidate.portfolio_url,
            "github": p.candidate.github,
            "visaStatus": p.candidate.visa_status,
        },
        "locationLabels": {
            "defaultLocation": p.location.default_location,
            "homeLabel": eff_home,
            "metroLabel": eff_metro,
        },
        "resumes": list_resume_meta(&state.config),
        "reportPreset": {
            "name": p.report_preset.name,
            "documentTitlePrefix": p.report_preset.document_title_prefix,
            "heading": eff_heading,
            "footerLabel": eff_footer,
            "maxBytes": p.report_preset.max_bytes,
            "localeRegion": p.report_preset.locale_region,
        },
        "portal": p.portal,
        "quickApply": p.quick_apply,
        "overrides": ovr,
    })
}

async fn get_profile(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let ovr = effective_profile_overrides(&state).await?;
    Ok(Json(build_profile_json(&state, &ovr)))
}

async fn put_profile_settings(
    State(state): State<AppState>,
    body_bytes: axum::body::Bytes,
) -> Result<Json<Value>, ApiError> {
    let body: Value = serde_json::from_slice(&body_bytes)
        .map_err(|_| ApiError::bad_request("INVALID_SETTINGS", "JSON object body required"))?;
    if !body.is_object() {
        return Err(ApiError::bad_request("INVALID_SETTINGS", "JSON object body required"));
    }
    let next = ProfileOverrides {
        candidate_name: norm_nullable_json(body.get("candidateName")),
        candidate_contact: norm_nullable_json(body.get("candidateContact")),
        home_label: norm_nullable_json(body.get("homeLabel")),
        metro_label: norm_nullable_json(body.get("metroLabel")),
        report_heading: norm_nullable_json(body.get("reportHeading")),
        report_footer: norm_nullable_json(body.get("reportFooter")),
        updated_at: None,
    };
    let repo = state.repo.clone();
    let updated = run_blocking(move || repo.upsert_profile_overrides(&next)).await?;
    if let Ok(mut guard) = state.overrides_cache.write() {
        *guard = Some(updated.clone());
    }
    Ok(Json(build_profile_json(&state, &updated)))
}

async fn post_effort_pdf(
    State(state): State<AppState>,
    body_bytes: axum::body::Bytes,
) -> Result<Json<crate::services::typst::EffortPdfResult>, ApiError> {
    let body: Value = serde_json::from_slice(&body_bytes).unwrap_or_else(|_| json!({}));
    let (from, to, today_iso) = resolve_effort_window(
        &state.config,
        body.get("from").and_then(|v| v.as_str()),
        body.get("to").and_then(|v| v.as_str()),
    )?;
    let list_only = body
        .get("listOnly")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let ovr = effective_profile_overrides(&state).await?;
    let p = &state.config.profile;
    let cand_name = first_non_empty(ovr.candidate_name.as_deref(), &p.candidate.full_name);
    let base_contact = p.candidate.formatted_contact();
    let cand_contact = first_non_empty(ovr.candidate_contact.as_deref(), &base_contact);
    let eff_preset = ReportPreset {
        name: p.report_preset.name.clone(),
        document_title_prefix: p.report_preset.document_title_prefix.clone(),
        heading: first_non_empty(ovr.report_heading.as_deref(), &p.report_preset.heading),
        footer_label: first_non_empty(ovr.report_footer.as_deref(), &p.report_preset.footer_label),
        max_bytes: p.report_preset.max_bytes,
        locale_region: p.report_preset.locale_region.clone(),
    };

    let repo = state.repo.clone();
    let data_dir = state.config.data_dir.clone();

    let pdf = run_blocking(move || {
        let report = repo.build_effort_report(&from, &to, &today_iso)?;
        compile_effort_pdf(&report, &data_dir, list_only, &cand_name, &cand_contact, &eff_preset)
    })
    .await?;

    Ok(Json(pdf))
}

async fn get_effort_pdf(
    State(state): State<AppState>,
    AxumPath(filename): AxumPath<String>,
) -> Result<Response, ApiError> {
    if !EFFORT_PDF_RE.is_match(&filename) {
        return Err(ApiError::not_found("PDF_NOT_FOUND", "Effort PDF not found"));
    }
    let out_dir = state.config.data_dir.join("output/workforce-australia");
    let file_path: PathBuf = out_dir.join(&filename);
    if !file_path.exists() || !file_path.is_file() {
        return Err(ApiError::not_found("PDF_NOT_FOUND", "Effort PDF not found"));
    }
    let bytes = fs::read(&file_path)
        .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Failed reading Effort PDF: {e}")))?;

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/pdf")
        .header(
            header::CONTENT_DISPOSITION,
            format!("inline; filename=\"{filename}\""),
        )
        .body(Body::from(bytes))
        .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Response build error: {e}")))
}

async fn get_resume(
    State(state): State<AppState>,
    AxumPath(filename): AxumPath<String>,
) -> Result<Response, ApiError> {
    let Some(file_path) = resolve_resume_file(&state.config, &filename) else {
        return Err(ApiError::not_found("RESUME_NOT_FOUND", "Resume PDF not found"));
    };
    let bytes = fs::read(&file_path)
        .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Failed reading resume: {e}")))?;

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/pdf")
        .header(
            header::CONTENT_DISPOSITION,
            format!("inline; filename=\"{filename}\""),
        )
        .body(Body::from(bytes))
        .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Response build error: {e}")))
}

async fn get_export_tracker_md(State(state): State<AppState>) -> Result<Response, ApiError> {
    let repo = state.repo.clone();
    let md = run_blocking(move || {
        let rows = repo.get_tracker_rows_for_export()?;
        Ok(to_tracker_markdown(&rows))
    })
    .await?;

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/markdown; charset=utf-8")
        .body(Body::from(md))
        .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Response build error: {e}")))
}

async fn get_export_jobs_csv(State(state): State<AppState>) -> Result<Response, ApiError> {
    let today_iso = state.config.effective_today_iso(None);
    let repo = state.repo.clone();
    let csv = run_blocking(move || {
        let (_, jobs, _) = repo.load_active_catalog(&today_iso)?;
        Ok(to_jobs_csv(&jobs))
    })
    .await?;

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/csv; charset=utf-8")
        .body(Body::from(csv))
        .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Response build error: {e}")))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EmailSyncPreviewRequest {
    source: String,
    #[serde(default)]
    since: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EmailSyncApplyRequest {
    #[serde(default)]
    updates: Vec<EmailSyncUpdateInput>,
    #[serde(default)]
    inserts: Vec<EmailSyncInsertInput>,
}

fn resolve_sync_script_path() -> Result<PathBuf, ApiError> {
    if let Ok(raw) = std::env::var("WORKBENCH_SYNC_SCRIPT") {
        let p = PathBuf::from(raw.trim());
        if p.is_file() {
            return Ok(p);
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        let candidate = cwd.join("scripts/sync-email-applications.ts");
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.parent().map(Path::to_path_buf);
        for _ in 0..6 {
            if let Some(d) = dir {
                let candidate = d.join("scripts/sync-email-applications.ts");
                if candidate.is_file() {
                    return Ok(candidate);
                }
                dir = d.parent().map(Path::to_path_buf);
            } else {
                break;
            }
        }
    }
    Err(ApiError::internal(
        "SYNC_SCRIPT_NOT_FOUND",
        "Could not locate scripts/sync-email-applications.ts. Set WORKBENCH_SYNC_SCRIPT or run from the repository root.",
    ))
}

async fn post_sync_emails_preview(
    State(state): State<AppState>,
    Json(body): Json<EmailSyncPreviewRequest>,
) -> Result<Json<Value>, ApiError> {
    let source = body.source.trim().to_ascii_lowercase();
    if source != "gmail" && source != "stalwart" && source != "all" {
        return Err(ApiError::bad_request(
            "INVALID_SYNC_SOURCE",
            "source must be one of: gmail, stalwart, all",
        ));
    }

    let since = body
        .since
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(ref s) = since
        && !ISO_DATE_RE.is_match(s)
    {
        return Err(ApiError::bad_request(
            "INVALID_SINCE_DATE",
            "since must be YYYY-MM-DD",
        ));
    }

    let script_path = resolve_sync_script_path()?;
    let bun_bin = std::env::var("WORKBENCH_BUN_BIN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "bun".to_string());
    let db_path = state.config.db_path.clone();
    let profile_dir = state.config.profile_dir.clone();

    let parsed = tokio::task::spawn_blocking(move || -> Result<Value, ApiError> {
        let mut cmd = std::process::Command::new(&bun_bin);
        cmd.arg(&script_path)
            .arg("--dry-run")
            .arg("--json")
            .arg("--db")
            .arg(&db_path);

        if source == "gmail" {
            cmd.arg("--gmail-only");
        } else if source == "stalwart" {
            cmd.arg("--stalwart-only");
        }

        if let Some(ref s) = since {
            cmd.arg("--since").arg(s);
        }

        if let Some(ref pd) = profile_dir {
            cmd.arg("--gmail-env").arg(pd.join("gmail.env"));
            cmd.arg("--stalwart-env").arg(pd.join("stalwart.env"));
        }

        let output = cmd.output().map_err(|e| {
            ApiError::service_unavailable(
                "EMAIL_SYNC_FAILED",
                format!("Failed running email sync runner ({bun_bin}): {e}"),
            )
        })?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let msg = if !stderr.is_empty() {
                stderr
            } else if !stdout.is_empty() {
                stdout
            } else {
                format!("Email sync failed with exit status {}", output.status)
            };
            return Err(ApiError::service_unavailable("EMAIL_SYNC_FAILED", msg));
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        serde_json::from_str::<Value>(stdout.trim()).map_err(|e| {
            ApiError::internal(
                "EMAIL_SYNC_PARSE_ERROR",
                format!("Failed parsing email sync preview JSON: {e}"),
            )
        })
    })
    .await
    .map_err(|e| ApiError::internal("INTERNAL_ERROR", format!("Email sync task panicked: {e}")))??;

    Ok(Json(parsed))
}

async fn post_sync_emails_apply(
    State(state): State<AppState>,
    Json(body): Json<EmailSyncApplyRequest>,
) -> Result<Json<Value>, ApiError> {
    for u in &body.updates {
        if u.existing_id <= 0 || u.to_status.trim().is_empty() {
            return Err(ApiError::bad_request(
                "INVALID_SYNC_UPDATE",
                "Each update requires existingId > 0 and non-empty toStatus",
            ));
        }
    }
    for ins in &body.inserts {
        if ins.company.trim().is_empty()
            || ins.role.trim().is_empty()
            || ins.status.trim().is_empty()
            || !ISO_DATE_RE.is_match(ins.date.trim())
        {
            return Err(ApiError::bad_request(
                "INVALID_SYNC_INSERT",
                "Each insert requires YYYY-MM-DD date and non-empty company, role, and status",
            ));
        }
    }

    let repo = state.repo.clone();
    let updates = body.updates;
    let inserts = body.inserts;
    let result = run_blocking(move || repo.apply_email_sync(&updates, &inserts)).await?;
    Ok(Json(json!(result)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateApplicationStatusRequest {
    status: String,
    #[serde(default)]
    note: Option<String>,
}

async fn patch_application_status(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<i64>,
    Json(body): Json<UpdateApplicationStatusRequest>,
) -> Result<Json<Value>, ApiError> {
    if id <= 0 {
        return Err(ApiError::bad_request(
            "INVALID_APPLICATION_ID",
            "Application id must be positive",
        ));
    }
    let trimmed = body.status.trim().to_string();
    if trimmed.is_empty() || trimmed.chars().count() > 80 {
        return Err(ApiError::bad_request(
            "INVALID_STATUS",
            "status must be 1..80 characters",
        ));
    }
    let note = body.note;
    let repo = state.repo.clone();
    let updated =
        run_blocking(move || repo.update_application_status(id, &trimmed, note.as_deref())).await?;
    let Some(res) = updated else {
        return Err(ApiError::not_found(
            "APPLICATION_NOT_FOUND",
            format!("Application #{id} not found"),
        ));
    };
    Ok(Json(json!(res)))
}
