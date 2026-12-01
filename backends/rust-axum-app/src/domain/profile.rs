use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::LazyLock;

const DEFAULT_EXAMPLE_PROFILE_JSON: &str = include_str!("../../../../profiles/example/profile.json");

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidateInfo {
    pub full_name: String,
    pub first_name: String,
    pub last_name: String,
    pub email: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default)]
    pub location: String,
    #[serde(default)]
    pub short_location: String,
    #[serde(default)]
    pub portfolio_url: String,
    #[serde(default)]
    pub github: String,
    #[serde(default)]
    pub visa_status: String,
}

impl CandidateInfo {
    pub fn formatted_contact(&self) -> String {
        let mut parts = Vec::new();
        if !self.short_location.trim().is_empty() {
            parts.push(self.short_location.trim());
        }
        if !self.email.trim().is_empty() {
            parts.push(self.email.trim());
        }
        parts.join(" · ")
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSuburbHint {
    pattern: String,
    resolved: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawLocationTier {
    #[serde(default = "default_kind")]
    kind: String,
    #[serde(default = "default_score")]
    score: f64,
    #[serde(default)]
    local_zone: bool,
    #[serde(default)]
    direct_transit: bool,
    #[serde(default)]
    transit_note: String,
    #[serde(default)]
    pattern: String,
    #[serde(default)]
    exclude_pattern: String,
}

fn default_kind() -> String {
    "regex".to_string()
}

fn default_score() -> f64 {
    4.0
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawLocationConfig {
    default_location: String,
    home_label: String,
    metro_label: String,
    generic_city_pattern: String,
    remote_resolved_label: String,
    remote_work_pattern: String,
    remote_onsite_conflict_pattern: String,
    #[serde(default)]
    generic_suburb_hints: Vec<RawSuburbHint>,
    #[serde(default)]
    tiers: Vec<RawLocationTier>,
    fallback_city_pattern: String,
    fallback_city_score: f64,
    #[serde(default)]
    fallback_city_local_zone: bool,
    #[serde(default)]
    fallback_city_direct_transit: bool,
    #[serde(default)]
    fallback_city_note: String,
    #[serde(default = "default_score")]
    default_score: f64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FitSummaryNotes {
    pub retail: String,
    pub office_admin: String,
    pub it_support: String,
    pub tech: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawFitConfig {
    summary_notes: FitSummaryNotes,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumeDef {
    pub key: String,
    pub file: String,
    pub subtitle: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportPreset {
    pub name: String,
    pub document_title_prefix: String,
    pub heading: String,
    pub footer_label: String,
    pub max_bytes: usize,
    pub locale_region: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortalConfig {
    pub default_portal: String,
    pub seek_site_key: String,
    pub seek_where: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickApplyTemplate {
    pub paragraphs: Vec<String>,
    pub pitch: String,
    pub sign_off: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickApplyConfig {
    pub templates: HashMap<String, QuickApplyTemplate>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawProfileFile {
    #[serde(default = "default_profile_id")]
    profile_id: String,
    candidate: CandidateInfo,
    location: RawLocationConfig,
    fit: RawFitConfig,
    #[serde(default)]
    resumes: Vec<ResumeDef>,
    report_preset: ReportPreset,
    portal: PortalConfig,
    quick_apply: QuickApplyConfig,
}

fn default_profile_id() -> String {
    "example".to_string()
}

#[derive(Clone, Debug)]
pub struct CompiledSuburbHint {
    pub pattern: Regex,
    pub resolved: String,
}

#[derive(Clone, Debug)]
pub struct CompiledLocationTier {
    pub kind: String,
    pub score: f64,
    pub local_zone: bool,
    pub direct_transit: bool,
    pub transit_note: String,
    pub pattern: Option<Regex>,
    pub exclude_pattern: Option<Regex>,
}

#[derive(Clone, Debug)]
pub struct CompiledLocationConfig {
    pub default_location: String,
    pub home_label: String,
    pub metro_label: String,
    pub generic_city_pattern: Regex,
    pub remote_resolved_label: String,
    pub remote_work_pattern: Regex,
    pub remote_onsite_conflict_pattern: Regex,
    pub generic_suburb_hints: Vec<CompiledSuburbHint>,
    pub tiers: Vec<CompiledLocationTier>,
    pub fallback_city_pattern: Regex,
    pub fallback_city_score: f64,
    pub fallback_city_local_zone: bool,
    pub fallback_city_direct_transit: bool,
    pub fallback_city_note: String,
    pub default_score: f64,
}

#[derive(Clone, Debug)]
pub struct CompiledProfile {
    pub profile_id: String,
    pub candidate: CandidateInfo,
    pub location: CompiledLocationConfig,
    pub fit_notes: FitSummaryNotes,
    pub resumes: Vec<ResumeDef>,
    pub report_preset: ReportPreset,
    pub portal: PortalConfig,
    pub quick_apply: QuickApplyConfig,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileOverrides {
    pub candidate_name: Option<String>,
    pub candidate_contact: Option<String>,
    pub home_label: Option<String>,
    pub metro_label: Option<String>,
    pub report_heading: Option<String>,
    pub report_footer: Option<String>,
    pub updated_at: Option<String>,
}

fn compile_regex(pat: &str, case_insensitive: bool) -> Regex {
    let full = if case_insensitive {
        format!("(?i){pat}")
    } else {
        pat.to_string()
    };
    Regex::new(&full).unwrap_or_else(|e| panic!("Invalid regex in profile `{pat}`: {e}"))
}

fn compile_raw(raw: RawProfileFile) -> CompiledProfile {
    let hints = raw
        .location
        .generic_suburb_hints
        .into_iter()
        .map(|h| CompiledSuburbHint {
            pattern: compile_regex(&h.pattern, true),
            resolved: h.resolved,
        })
        .collect();

    let tiers = raw
        .location
        .tiers
        .into_iter()
        .map(|t| CompiledLocationTier {
            kind: t.kind,
            score: t.score,
            local_zone: t.local_zone,
            direct_transit: t.direct_transit,
            transit_note: t.transit_note,
            pattern: if t.pattern.trim().is_empty() {
                None
            } else {
                Some(compile_regex(&t.pattern, false))
            },
            exclude_pattern: if t.exclude_pattern.trim().is_empty() {
                None
            } else {
                Some(compile_regex(&t.exclude_pattern, false))
            },
        })
        .collect();

    CompiledProfile {
        profile_id: raw.profile_id,
        candidate: raw.candidate,
        location: CompiledLocationConfig {
            default_location: raw.location.default_location,
            home_label: raw.location.home_label,
            metro_label: raw.location.metro_label,
            generic_city_pattern: compile_regex(&raw.location.generic_city_pattern, true),
            remote_resolved_label: raw.location.remote_resolved_label,
            remote_work_pattern: compile_regex(&raw.location.remote_work_pattern, false),
            remote_onsite_conflict_pattern: compile_regex(
                &raw.location.remote_onsite_conflict_pattern,
                true,
            ),
            generic_suburb_hints: hints,
            tiers,
            fallback_city_pattern: compile_regex(&raw.location.fallback_city_pattern, false),
            fallback_city_score: raw.location.fallback_city_score,
            fallback_city_local_zone: raw.location.fallback_city_local_zone,
            fallback_city_direct_transit: raw.location.fallback_city_direct_transit,
            fallback_city_note: raw.location.fallback_city_note,
            default_score: raw.location.default_score,
        },
        fit_notes: raw.fit.summary_notes,
        resumes: raw.resumes,
        report_preset: raw.report_preset,
        portal: raw.portal,
        quick_apply: raw.quick_apply,
    }
}

static DEFAULT_EXAMPLE: LazyLock<CompiledProfile> = LazyLock::new(|| {
    let raw: RawProfileFile = serde_json::from_str(DEFAULT_EXAMPLE_PROFILE_JSON)
        .expect("Built-in profiles/example/profile.json must parse");
    compile_raw(raw)
});

pub fn default_example_profile() -> &'static CompiledProfile {
    &DEFAULT_EXAMPLE
}

pub fn load_profile_from_file(path: &Path) -> CompiledProfile {
    let raw_str = fs::read_to_string(path)
        .unwrap_or_else(|e| panic!("Failed reading profile {}: {e}", path.display()));
    let raw: RawProfileFile = serde_json::from_str(&raw_str)
        .unwrap_or_else(|e| panic!("Failed parsing profile {}: {e}", path.display()));
    compile_raw(raw)
}

pub fn load_profile(profile_dir: Option<&Path>) -> CompiledProfile {
    if let Some(dir) = profile_dir {
        let p = dir.join("profile.json");
        if p.is_file() {
            return load_profile_from_file(&p);
        }
    }
    DEFAULT_EXAMPLE.clone()
}
