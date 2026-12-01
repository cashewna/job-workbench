use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Sector {
    Tech,
    #[serde(rename = "Office Admin")]
    OfficeAdmin,
    Retail,
    Other,
}

impl Sector {
    pub fn as_str(&self) -> &'static str {
        match self {
            Sector::Tech => "Tech",
            Sector::OfficeAdmin => "Office Admin",
            Sector::Retail => "Retail",
            Sector::Other => "Other",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum TriageStatus {
    Todo,
    Saved,
    Skip,
}

impl TriageStatus {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "Todo" => Some(TriageStatus::Todo),
            "Saved" => Some(TriageStatus::Saved),
            "Skip" => Some(TriageStatus::Skip),
            _ => None,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            TriageStatus::Todo => "Todo",
            TriageStatus::Saved => "Saved",
            TriageStatus::Skip => "Skip",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum ResumeTrack {
    Tech,
    #[serde(rename = "IT Support")]
    ItSupport,
    #[serde(rename = "Retail & Admin")]
    RetailAndAdmin,
}

impl ResumeTrack {
    pub fn as_str(&self) -> &'static str {
        match self {
            ResumeTrack::Tech => "Tech",
            ResumeTrack::ItSupport => "IT Support",
            ResumeTrack::RetailAndAdmin => "Retail & Admin",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ClMode {
    Agy,
    Quick,
}

impl ClMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            ClMode::Agy => "agy",
            ClMode::Quick => "quick",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizedUrl {
    pub url: String,
    pub portal: String,
    pub label: String,
    pub seek_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobLink {
    pub label: String,
    pub portal: String,
    pub url: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JdIntel {
    #[serde(default)]
    pub salary_label: Option<String>,
    #[serde(default)]
    pub teaser: Option<String>,
    #[serde(default)]
    pub bullet_points: Option<Vec<String>>,
    #[serde(default)]
    pub criteria: Option<Vec<String>>,
    #[serde(default)]
    pub classification: Option<String>,
    #[serde(default)]
    pub subclassification: Option<String>,
    #[serde(default)]
    pub work_arrangement: Option<String>,
    #[serde(default)]
    pub location_label: Option<String>,
    #[serde(default)]
    pub resolved_location: Option<String>,
    #[serde(default)]
    pub fit_score: Option<f64>,
    #[serde(default)]
    pub oferta_score: Option<f64>,
    #[serde(default)]
    pub jd_summary: Option<String>,
    #[serde(default)]
    pub closed: Option<bool>,
    #[serde(default)]
    pub licence_risk: Option<bool>,
    #[serde(default)]
    pub source: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JdIntelRegistry {
    #[serde(default)]
    pub by_seek_id: HashMap<String, JdIntel>,
    #[serde(default)]
    pub by_wfa_id: HashMap<String, JdIntel>,
    #[serde(default)]
    pub by_li_id: HashMap<String, JdIntel>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobInput {
    #[serde(default)]
    pub raw_url: Option<String>,
    pub url: String,
    #[serde(default)]
    pub portal: Option<String>,
    #[serde(default)]
    pub link_label: Option<String>,
    #[serde(default)]
    pub seek_id: Option<String>,
    pub company: String,
    pub role: String,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub work_type: Option<String>,
    #[serde(default)]
    pub posted: Option<String>,
    #[serde(default)]
    pub closes: Option<String>,
    #[serde(default)]
    pub raw_meta: Option<String>,
    #[serde(default)]
    pub triage_status: Option<TriageStatus>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocationScore {
    pub resolved_location: String,
    pub loc_score: f64,
    pub hills: bool,
    pub metro_cbd: bool,
    pub transit_note: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CompBandKind {
    Unknown,
    Junior,
    Mid,
    Senior,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompBand {
    pub band: CompBandKind,
    pub detail: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FitScore {
    pub fit_score: f64,
    pub reason: String,
    pub licence_risk: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoredJob {
    pub sector: Sector,
    pub resolved_location: String,
    pub hills: bool,
    pub metro_cbd: bool,
    pub loc_score: f64,
    pub fit_score: f64,
    pub licence_risk: bool,
    pub rating: f64,
    pub salary: String,
    pub resume_track: ResumeTrack,
    pub cl_mode: ClMode,
    pub timing: String,
    pub urgent: bool,
    pub fresh: bool,
    pub note: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogJob {
    pub id: String,
    pub sector: Sector,
    pub company: String,
    pub role: String,
    pub location: String,
    pub hills: bool,
    pub metro_cbd: bool,
    pub work_type: String,
    pub salary: String,
    pub timing: String,
    pub posted: String,
    pub closes: String,
    pub urgent: bool,
    pub fresh: bool,
    pub loc_score: f64,
    pub fit_score: f64,
    pub licence_risk: bool,
    pub rating: f64,
    pub resume_track: ResumeTrack,
    pub cl_mode: ClMode,
    pub note: String,
    pub triage_status: TriageStatus,
    pub tracker_num: Option<i64>,
    pub tracker_status: Option<String>,
    pub links: Vec<JobLink>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogCounts {
    pub total: usize,
    pub fresh: usize,
    pub tech: usize,
    pub office_admin: usize,
    pub retail: usize,
    pub other: usize,
    pub hills: usize,
    pub metro_cbd: usize,
    pub urgent: usize,
}

#[derive(Clone, Debug)]
pub struct TrackerMatch {
    pub num: i64,
    pub company: String,
    pub role: String,
    pub score: String,
    pub status: String,
    pub url: String,
}

#[derive(Clone, Debug, Default)]
pub struct TrackerIndex {
    pub by_url: HashMap<String, TrackerMatch>,
    pub by_seek_id: HashMap<String, TrackerMatch>,
    pub by_wfa_id: HashMap<String, TrackerMatch>,
    pub by_company_role: HashMap<String, TrackerMatch>,
}

#[derive(Clone, Debug, Default)]
pub struct SeekJobMetadata {
    pub seek_id: String,
    pub title: String,
    pub role: String,
    pub company: String,
    pub location: String,
    pub work_type: String,
    pub posted_date: String,
    pub salary_label: String,
    pub teaser: String,
    pub bullet_points: Vec<String>,
    pub classification: String,
    pub subclassification: String,
    pub work_arrangement: String,
}

#[derive(Clone, Debug, Default)]
pub struct JsonLdLookupResult {
    pub fetched: bool,
    pub source: Option<String>,
    pub role: String,
    pub company: String,
    pub location: String,
    pub work_type: String,
    pub posted_date: String,
    pub teaser: String,
    pub page_title: String,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffortRowInput {
    pub num: i64,
    pub date: String,
    pub date_basis: String,
    pub company: String,
    pub role: String,
    pub status: String,
    pub via: String,
    pub reference: String,
    pub url: String,
    pub evidence_files: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct EffortReportInput {
    pub from: String,
    pub to: String,
    pub generated_on: String,
    pub total: usize,
    pub with_evidence: usize,
    pub missing_evidence: usize,
    pub rows: Vec<EffortRowInput>,
}
