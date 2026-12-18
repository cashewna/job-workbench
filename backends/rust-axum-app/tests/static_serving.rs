use job_workbench_rust::config::WorkbenchConfig;
use job_workbench_rust::db::WorkbenchRepository;
use job_workbench_rust::domain::profile::load_profile;
use job_workbench_rust::routes::{AppState, build_router};
use reqwest::Client;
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
        "jw-static-test-{label}-{}-{n}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create temp test dir");
    dir
}

async fn spawn_server(static_dir: Option<PathBuf>) -> (String, PathBuf) {
    let work_dir = make_temp_dir(if static_dir.is_some() { "with-static" } else { "no-static" });
    let db_path = work_dir.join("test.db");
    let data_dir = work_dir.join("data");
    fs::create_dir_all(&data_dir).expect("create data dir");

    let profile = Arc::new(load_profile(None));
    let repo = Arc::new(
        WorkbenchRepository::open_with_profile(&db_path, profile.clone())
            .expect("open test SQLite repo"),
    );

    let cfg = Arc::new(WorkbenchConfig {
        host: "127.0.0.1".to_string(),
        port: 0,
        db_path,
        data_dir,
        profile_dir: None,
        profile,
        seek_base_url: "http://127.0.0.1:1/unused".to_string(),
        today_override: "2026-12-18".to_string(),
        runtime_name: "rust-axum-test".to_string(),
        static_dir,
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
        .expect("bind ephemeral port");
    let addr = listener.local_addr().expect("local addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    (format!("http://{addr}"), work_dir)
}

#[tokio::test]
async fn serves_static_assets_and_spa_fallback_when_configured() {
    let root = make_temp_dir("static-root");
    let static_dir = root.join("dist");
    fs::create_dir_all(static_dir.join("assets")).expect("create assets dir");

    let index_html = "<!doctype html><html><body>workbench-test</body></html>";
    let app_js = "console.log('workbench-js');";
    let secret_txt = "top-secret-outside-root";

    fs::write(static_dir.join("index.html"), index_html).expect("write index.html");
    fs::write(static_dir.join("assets/app.js"), app_js).expect("write app.js");
    fs::write(root.join("secret.txt"), secret_txt).expect("write secret.txt");

    let (base, work_dir) = spawn_server(Some(static_dir)).await;
    let client = Client::new();

    // 1. GET / -> index.html with text/html and no-cache
    let res = client.get(format!("{base}/")).send().await.expect("GET /");
    assert_eq!(res.status().as_u16(), 200);
    let ct = res
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(ct.contains("text/html"), "unexpected content-type: {ct}");
    let cc = res
        .headers()
        .get("cache-control")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(cc.contains("no-cache"), "unexpected cache-control: {cc}");
    assert_eq!(res.text().await.unwrap(), index_html);

    // 2. GET /assets/app.js -> javascript + immutable
    let res = client
        .get(format!("{base}/assets/app.js"))
        .send()
        .await
        .expect("GET /assets/app.js");
    assert_eq!(res.status().as_u16(), 200);
    let ct = res
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(ct.contains("javascript"), "unexpected content-type: {ct}");
    let cc = res
        .headers()
        .get("cache-control")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(cc.contains("immutable"), "unexpected cache-control: {cc}");
    assert_eq!(res.text().await.unwrap(), app_js);

    // 3. GET /applications/42 (SPA route without extension) -> index.html
    let res = client
        .get(format!("{base}/applications/42"))
        .send()
        .await
        .expect("GET /applications/42");
    assert_eq!(res.status().as_u16(), 200);
    assert_eq!(res.text().await.unwrap(), index_html);

    // 4. GET /assets/missing.js (missing asset with extension) -> 404
    let res = client
        .get(format!("{base}/assets/missing.js"))
        .send()
        .await
        .expect("GET /assets/missing.js");
    assert_eq!(res.status().as_u16(), 404);

    // 5. GET /api/does-not-exist -> 404 JSON (not index.html)
    let res = client
        .get(format!("{base}/api/does-not-exist"))
        .send()
        .await
        .expect("GET /api/does-not-exist");
    assert_eq!(res.status().as_u16(), 404);
    let ct = res
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(ct.contains("application/json"), "expected json 404, got {ct}");
    let body = res.text().await.unwrap();
    assert!(!body.contains("workbench-test"), "API 404 leaked index.html");

    // 6. Path traversal /../secret.txt -> 404, never secret.txt
    let res = client
        .get(format!("{base}/../secret.txt"))
        .send()
        .await
        .expect("GET /../secret.txt");
    assert_eq!(res.status().as_u16(), 404);
    let body = res.text().await.unwrap();
    assert!(!body.contains(secret_txt), "traversal leaked secret.txt");

    let _ = fs::remove_dir_all(&root);
    let _ = fs::remove_dir_all(&work_dir);
}

#[tokio::test]
async fn returns_404_on_root_when_static_dir_not_configured() {
    let (base, work_dir) = spawn_server(None).await;
    let client = Client::new();

    let res = client.get(format!("{base}/")).send().await.expect("GET /");
    assert_eq!(res.status().as_u16(), 404);

    let _ = fs::remove_dir_all(&work_dir);
}
