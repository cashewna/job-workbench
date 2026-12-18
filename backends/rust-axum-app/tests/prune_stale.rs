use axum::{Router, extract::Path as AxumPath, http::StatusCode, routing::get};
use job_workbench_rust::config::WorkbenchConfig;
use job_workbench_rust::db::{AddJobInputPayload, WorkbenchRepository};
use job_workbench_rust::domain::profile::load_profile;
use job_workbench_rust::domain::types::JdIntel;
use job_workbench_rust::routes::{AppState, build_router};
use reqwest::Client;
use rusqlite::Connection;
use serde_json::{Value, json};
use std::fs;
use std::path::PathBuf;
use std::sync::{
    Arc, RwLock,
    atomic::{AtomicBool, AtomicU64, Ordering},
};

static COUNTER: AtomicU64 = AtomicU64::new(0);

fn make_temp_dir(label: &str) -> PathBuf {
    let n = COUNTER.fetch_add(1, Ordering::SeqCst);
    let dir = std::env::temp_dir().join(format!(
        "jw-prune-test-{label}-{}-{n}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create temp test dir");
    dir
}

async fn mock_seek(AxumPath(id): AxumPath<String>) -> (StatusCode, String) {
    match id.as_str() {
        "1001" => (
            StatusCode::OK,
            r#"<html><script>window.__DATA__={"isExpired":true,"status":"Expired"};</script></html>"#
                .to_string(),
        ),
        "1002" => (
            StatusCode::OK,
            r#"<html><script>window.__DATA__={"isExpired":false,"status":"Active"};</script></html>"#
                .to_string(),
        ),
        "1003" => (
            StatusCode::FORBIDDEN,
            "<html><title>Attention Required! | Cloudflare</title></html>".to_string(),
        ),
        _ => (StatusCode::NOT_FOUND, "Not Found".to_string()),
    }
}

async fn mock_wfa(AxumPath(id): AxumPath<String>) -> (StatusCode, String) {
    match id.as_str() {
        "2001" => (
            StatusCode::OK,
            r#"{"closedDate":"2026-12-01T00:00:00","status":"Closed"}"#.to_string(),
        ),
        "2002" => (
            StatusCode::OK,
            r#"{"closedDate":"2026-12-30T00:00:00","status":"Active"}"#.to_string(),
        ),
        _ => (StatusCode::NOT_FOUND, "Not Found".to_string()),
    }
}

async fn mock_generic(AxumPath(slug): AxumPath<String>) -> (StatusCode, String) {
    match slug.as_str() {
        "gone-404" => (StatusCode::NOT_FOUND, "Not found".to_string()),
        "gone-410" => (StatusCode::GONE, "Gone".to_string()),
        "rate-limited" => (StatusCode::TOO_MANY_REQUESTS, "Slow down".to_string()),
        "gone-text" => (
            StatusCode::OK,
            "<html><body><p>This job is no longer available.</p></body></html>".to_string(),
        ),
        "active" => (
            StatusCode::OK,
            "<html><body><h1>Software Engineer</h1><button>Apply</button></body></html>"
                .to_string(),
        ),
        _ => (StatusCode::NOT_FOUND, "Not found".to_string()),
    }
}

async fn spawn_mock_portals() -> String {
    let app = Router::new()
        .route("/seek/{id}", get(mock_seek))
        .route("/wfa/{id}", get(mock_wfa))
        .route("/generic/{slug}", get(mock_generic));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind mock portals");
    let addr = listener.local_addr().expect("mock local addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    format!("http://{addr}")
}

fn seed_job(
    repo: &WorkbenchRepository,
    url: &str,
    portal: &str,
    external_id: Option<&str>,
    company: &str,
    role: &str,
    closes_date: &str,
) -> String {
    let created = repo
        .insert_job(
            &AddJobInputPayload {
                url: url.to_string(),
                canonical_url: url.to_string(),
                portal: portal.to_string(),
                link_label: portal.to_string(),
                external_id: external_id.map(str::to_string),
                company: company.to_string(),
                role: role.to_string(),
                location: "Sydney NSW".to_string(),
                work_type: "Full time".to_string(),
                posted_date: "2026-12-01".to_string(),
                closes_date: closes_date.to_string(),
                raw_meta: String::new(),
                intel: None,
            },
            "2026-12-18",
        )
        .expect("insert job");
    created.id
}

#[tokio::test]
async fn prune_stale_soft_closes_expired_and_preserves_intel() {
    let mock_base = spawn_mock_portals().await;
    unsafe {
        std::env::set_var("WORKBENCH_PRUNE_SEEK_HTML_BASE", format!("{mock_base}/seek"));
        std::env::set_var("WORKBENCH_PRUNE_WFA_API_BASE", format!("{mock_base}/wfa"));
    }

    let work_dir = make_temp_dir("prune");
    let db_path = work_dir.join("test.db");
    let data_dir = work_dir.join("data");
    fs::create_dir_all(&data_dir).expect("create data dir");

    let profile = Arc::new(load_profile(None));
    let repo = Arc::new(
        WorkbenchRepository::open_with_profile(&db_path, profile.clone())
            .expect("open test SQLite repo"),
    );

    // 1. Past closes_date (active URL, closed by date)
    seed_job(
        &repo,
        &format!("{mock_base}/generic/active?past=1"),
        "ATS",
        None,
        "PastCo",
        "Past Role",
        "2026-12-10",
    );
    // 2. SEEK expired with existing intel that must be preserved
    let seek_expired_id = seed_job(
        &repo,
        "https://www.seek.com.au/job/1001",
        "SEEK",
        Some("1001"),
        "SeekExpiredCo",
        "Expired Role",
        "",
    );
    repo.upsert_intel(
        &seek_expired_id,
        &JdIntel {
            salary_label: Some("$120k".to_string()),
            teaser: None,
            bullet_points: None,
            criteria: None,
            classification: None,
            subclassification: None,
            work_arrangement: None,
            location_label: None,
            resolved_location: None,
            fit_score: Some(88.0),
            oferta_score: None,
            jd_summary: Some("Keep me".to_string()),
            closed: Some(false),
            licence_risk: None,
            source: Some("manual".to_string()),
        },
        "2026-12-18",
    )
    .expect("seed intel");

    // 3. SEEK active
    seed_job(&repo, "https://www.seek.com.au/job/1002", "SEEK", Some("1002"), "SeekActiveCo", "Active Role", "");
    // 4. SEEK Cloudflare 403 -> skipped
    seed_job(&repo, "https://www.seek.com.au/job/1003", "SEEK", Some("1003"), "SeekCfCo", "CF Role", "");
    // 5. WFA closed
    seed_job(&repo, "https://www.workforceaustralia.gov.au/individuals/jobs/details/2001", "Workforce AU", Some("2001"), "WfaClosedCo", "WFA Closed", "");
    // 6. WFA active
    seed_job(&repo, "https://www.workforceaustralia.gov.au/individuals/jobs/details/2002", "Workforce AU", Some("2002"), "WfaActiveCo", "WFA Active", "");
    // 7. WFA 404
    seed_job(&repo, "https://www.workforceaustralia.gov.au/individuals/jobs/details/2003", "Workforce AU", Some("2003"), "Wfa404Co", "WFA 404", "");
    // 8-12. Generic cases
    seed_job(&repo, &format!("{mock_base}/generic/gone-404"), "ATS", None, "Gen404Co", "Gen 404", "");
    seed_job(&repo, &format!("{mock_base}/generic/gone-410"), "ATS", None, "Gen410Co", "Gen 410", "");
    seed_job(&repo, &format!("{mock_base}/generic/rate-limited"), "LinkedIn", None, "Li429Co", "LI 429", "");
    seed_job(&repo, &format!("{mock_base}/generic/gone-text"), "ATS", None, "GenTextCo", "Gen Gone Text", "");
    seed_job(&repo, &format!("{mock_base}/generic/active"), "ATS", None, "GenActiveCo", "Gen Active", "");

    let cfg = Arc::new(WorkbenchConfig {
        host: "127.0.0.1".to_string(),
        port: 0,
        db_path: db_path.clone(),
        data_dir,
        profile_dir: None,
        profile,
        seek_base_url: "http://127.0.0.1:1/unused".to_string(),
        today_override: "2026-12-18".to_string(),
        runtime_name: "rust-axum-test".to_string(),
        static_dir: None,
    });

    let state = AppState {
        repo,
        config: cfg,
        http: Client::builder().build().expect("build reqwest client"),
        scrape_running: Arc::new(AtomicBool::new(false)),
        prune_running: Arc::new(AtomicBool::new(false)),
        overrides_cache: Arc::new(RwLock::new(None)),
    };

    let app = build_router(state);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind app");
    let addr = listener.local_addr().expect("app addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    let base = format!("http://{addr}");
    let client = Client::new();

    // Dry run must not mutate DB
    let dry_res = client
        .post(format!("{base}/api/jobs/prune-stale"))
        .json(&json!({ "dryRun": true, "concurrency": 4 }))
        .send()
        .await
        .expect("POST prune-stale dryRun");
    assert_eq!(dry_res.status().as_u16(), 200);
    let dry_json: Value = dry_res.json().await.expect("parse dryRun json");
    assert_eq!(dry_json["dryRun"], true);
    assert_eq!(dry_json["checked"], 12);
    assert_eq!(dry_json["closed"], 7);
    assert_eq!(dry_json["stillActive"], 3);
    assert_eq!(dry_json["skipped"], 2);

    let jobs_before: Value = client
        .get(format!("{base}/api/jobs"))
        .send()
        .await
        .expect("GET /api/jobs")
        .json()
        .await
        .expect("parse jobs");
    assert_eq!(jobs_before["jobs"].as_array().unwrap().len(), 12);

    // Real run soft-closes the 7 stale jobs
    let run_res = client
        .post(format!("{base}/api/jobs/prune-stale"))
        .json(&json!({ "dryRun": false, "concurrency": 4 }))
        .send()
        .await
        .expect("POST prune-stale apply");
    assert_eq!(run_res.status().as_u16(), 200);
    let run_json: Value = run_res.json().await.expect("parse apply json");
    assert_eq!(run_json["dryRun"], false);
    assert_eq!(run_json["closed"], 7);

    let jobs_after: Value = client
        .get(format!("{base}/api/jobs"))
        .send()
        .await
        .expect("GET /api/jobs after")
        .json()
        .await
        .expect("parse jobs after");
    assert_eq!(jobs_after["jobs"].as_array().unwrap().len(), 5);

    // Verify existing job_intel fields were preserved on seek_expired_id
    let con = Connection::open(&db_path).expect("open sqlite");
    let (closed, salary, summary): (i64, String, String) = con
        .query_row(
            "SELECT closed, salary_label, jd_summary FROM job_intel WHERE job_id = ?1",
            [&seek_expired_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .expect("query preserved intel");
    assert_eq!(closed, 1);
    assert_eq!(salary, "$120k");
    assert_eq!(summary, "Keep me");

    let _ = fs::remove_dir_all(&work_dir);
}
