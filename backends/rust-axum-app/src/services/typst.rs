use crate::domain::profile::ReportPreset;
use crate::domain::types::EffortReportInput;
use crate::domain::typst_builder::{MAX_WORKFORCE_BYTES, build_effort_typst_source_with_preset};
use regex::{Captures, Regex};
use serde::Serialize;
use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::LazyLock;
use std::sync::atomic::{AtomicU64, Ordering};

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);
static IMAGE_LINE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?m)^([ \t]*)#align\(center\)\[#image\("/data/evidence/([^"]+)",[^\]]*\)\]"#).unwrap()
});

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EffortPdfResult {
    pub filename: String,
    pub download_url: String,
    pub size_bytes: usize,
    pub under_limit: bool,
    pub list_only: bool,
    pub fallback_applied: bool,
    pub total: usize,
    pub with_evidence: usize,
    pub missing_evidence: usize,
}

fn guard_missing_evidence_images(source: &str, data_dir: &Path) -> String {
    IMAGE_LINE_RE
        .replace_all(source, |caps: &Captures| {
            let full = &caps[0];
            let indent = &caps[1];
            let rel_path = &caps[2];
            let disk_path = data_dir.join("evidence").join(rel_path);
            if disk_path.exists() {
                full.to_string()
            } else {
                format!(
                    "{indent}#align(center)[#text(size: 7.5pt, fill: muted)[(Evidence file not on disk)]]"
                )
            }
        })
        .to_string()
}

struct TempWorkDir(PathBuf);

impl TempWorkDir {
    fn create() -> Result<Self, String> {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        let path = std::env::temp_dir().join(format!("jw-typst-rust-{pid}-{seq}"));
        fs::create_dir_all(&path).map_err(|e| format!("Failed creating temp typst dir: {e}"))?;
        Ok(Self(path))
    }
}

impl Drop for TempWorkDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn run_typst_compile(source: &str, data_dir: &Path, out_pdf_path: &Path) -> Result<usize, String> {
    let work_dir = TempWorkDir::create()?;
    symlink(data_dir, work_dir.0.join("data"))
        .map_err(|e| format!("Failed symlinking data dir for typst: {e}"))?;
    let typ_path = work_dir.0.join("effort.typ");
    let guarded = guard_missing_evidence_images(source, data_dir);
    fs::write(&typ_path, guarded).map_err(|e| format!("Failed writing effort.typ: {e}"))?;

    let output = Command::new("typst")
        .arg("compile")
        .arg("--root")
        .arg(&work_dir.0)
        .arg(&typ_path)
        .arg(out_pdf_path)
        .output()
        .map_err(|e| format!("Failed invoking typst CLI: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        return Err(format!(
            "typst compile failed ({:?}): {}{}",
            output.status.code(),
            stderr,
            stdout
        ));
    }

    let meta = fs::metadata(out_pdf_path)
        .map_err(|e| format!("Failed reading compiled PDF size: {e}"))?;
    Ok(meta.len() as usize)
}

pub fn compile_effort_pdf(
    report: &EffortReportInput,
    data_dir: &Path,
    requested_list_only: bool,
    candidate_name: &str,
    candidate_contact: &str,
    preset: &ReportPreset,
) -> Result<EffortPdfResult, String> {
    let out_dir = data_dir.join("output/workforce-australia");
    fs::create_dir_all(&out_dir).map_err(|e| format!("Failed creating effort PDF dir: {e}"))?;
    let max_bytes = if preset.max_bytes > 0 {
        preset.max_bytes
    } else {
        MAX_WORKFORCE_BYTES
    };

    let suffix = if requested_list_only { "-list-only" } else { "" };
    let mut filename = format!("job-search-effort-{}-to-{}{suffix}.pdf", report.from, report.to);
    let mut out_pdf_path = out_dir.join(&filename);

    let mut size_bytes = run_typst_compile(
        &build_effort_typst_source_with_preset(
            report,
            !requested_list_only,
            candidate_name,
            candidate_contact,
            preset,
        ),
        data_dir,
        &out_pdf_path,
    )?;
    let mut fallback_applied = false;
    let mut final_list_only = requested_list_only;

    if !requested_list_only && size_bytes >= max_bytes {
        filename = format!("job-search-effort-{}-to-{}-list-only.pdf", report.from, report.to);
        out_pdf_path = out_dir.join(&filename);
        size_bytes = run_typst_compile(
            &build_effort_typst_source_with_preset(
                report,
                false,
                candidate_name,
                candidate_contact,
                preset,
            ),
            data_dir,
            &out_pdf_path,
        )?;
        fallback_applied = true;
        final_list_only = true;
    }

    Ok(EffortPdfResult {
        download_url: format!("/api/effort-pdf/{filename}"),
        filename,
        size_bytes,
        under_limit: size_bytes < max_bytes,
        list_only: final_list_only,
        fallback_applied,
        total: report.total,
        with_evidence: report.with_evidence,
        missing_evidence: report.missing_evidence,
    })
}
