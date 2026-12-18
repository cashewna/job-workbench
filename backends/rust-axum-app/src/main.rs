use job_workbench_rust::config::WorkbenchConfig;
use job_workbench_rust::db::WorkbenchRepository;
use job_workbench_rust::routes::{AppState, build_router};
use reqwest::Client;
use std::net::SocketAddr;
use std::sync::{Arc, RwLock, atomic::AtomicBool};

#[tokio::main]
async fn main() {
    let cfg = Arc::new(WorkbenchConfig::load("rust-axum"));
    let repo = Arc::new(
        WorkbenchRepository::open_with_profile(&cfg.db_path, cfg.profile.clone())
            .expect("Failed initializing SQLite WorkbenchRepository"),
    );

    let state = AppState {
        repo,
        config: cfg.clone(),
        http: Client::builder()
            .build()
            .expect("Failed building reqwest Client"),
        scrape_running: Arc::new(AtomicBool::new(false)),
        prune_running: Arc::new(AtomicBool::new(false)),
        overrides_cache: Arc::new(RwLock::new(None)),
    };

    let app = build_router(state);
    let addr: SocketAddr = format!("{}:{}", cfg.host, cfg.port)
        .parse()
        .expect("Invalid WORKBENCH_HOST:WORKBENCH_PORT bind address");

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed binding TCP listener");

    if let Some(static_dir) = &cfg.static_dir {
        println!(
            "[{}] listening on http://{}:{} (db={}, static={})",
            cfg.runtime_name,
            cfg.host,
            cfg.port,
            cfg.db_path.display(),
            static_dir.display()
        );
    } else {
        println!(
            "[{}] listening on http://{}:{} (db={})",
            cfg.runtime_name,
            cfg.host,
            cfg.port,
            cfg.db_path.display()
        );
    }

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("Axum server exited with error");
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sigterm) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sigterm.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}
