use crate::domain::profile::{CompiledProfile, load_profile};
use chrono::Local;
use regex::Regex;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};

static ISO_DATE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d{4}-\d{2}-\d{2}$").unwrap());

#[derive(Clone, Debug)]
pub struct WorkbenchConfig {
    pub host: String,
    pub port: u16,
    pub db_path: PathBuf,
    pub data_dir: PathBuf,
    pub profile_dir: Option<PathBuf>,
    pub profile: Arc<CompiledProfile>,
    pub seek_base_url: String,
    pub today_override: String,
    pub runtime_name: String,
    pub static_dir: Option<PathBuf>,
}

impl WorkbenchConfig {
    pub fn load(default_runtime_name: &str) -> Self {
        let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
        let data_dir = match std::env::var("WORKBENCH_DATA_DIR") {
            Ok(v) if !v.trim().is_empty() => resolve_path(&cwd, v.trim()),
            _ => cwd.join("data"),
        };
        let profile_dir = match std::env::var("WORKBENCH_PROFILE_DIR") {
            Ok(v) if !v.trim().is_empty() => Some(resolve_path(&cwd, v.trim())),
            _ => None,
        };
        let profile = Arc::new(load_profile(profile_dir.as_deref()));
        let db_path = match std::env::var("WORKBENCH_DB_PATH") {
            Ok(v) if !v.trim().is_empty() => resolve_path(&cwd, v.trim()),
            _ => data_dir.join("workbench.db"),
        };
        let host = std::env::var("WORKBENCH_HOST")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "127.0.0.1".to_string());
        let port = std::env::var("WORKBENCH_PORT")
            .ok()
            .and_then(|s| s.trim().parse::<u16>().ok())
            .unwrap_or(4325);
        let seek_base_url = std::env::var("WORKBENCH_SEEK_BASE_URL")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "https://au.seek.com/api/jobsearch/v5/search".to_string());
        let today_override = std::env::var("WORKBENCH_TODAY")
            .ok()
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        let runtime_name = std::env::var("WORKBENCH_RUNTIME_NAME")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| default_runtime_name.to_string());
        let static_dir = match std::env::var("WORKBENCH_STATIC_DIR") {
            Ok(v) if !v.trim().is_empty() => Some(resolve_path(&cwd, v.trim())),
            _ => None,
        };

        Self {
            host,
            port,
            db_path,
            data_dir,
            profile_dir,
            profile,
            seek_base_url,
            today_override,
            runtime_name,
            static_dir,
        }
    }

    pub fn effective_today_iso(&self, override_val: Option<&str>) -> String {
        if let Some(ov) = override_val {
            let trimmed = ov.trim();
            if ISO_DATE_RE.is_match(trimmed) {
                return trimmed.to_string();
            }
        }
        if !self.today_override.is_empty() && ISO_DATE_RE.is_match(&self.today_override) {
            return self.today_override.clone();
        }
        Local::now().format("%Y-%m-%d").to_string()
    }
}

fn resolve_path(base: &Path, raw: &str) -> PathBuf {
    let p = PathBuf::from(raw);
    if p.is_absolute() {
        p
    } else {
        base.join(p)
    }
}
