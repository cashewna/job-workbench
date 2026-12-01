use job_workbench_rust::domain::location::score_location_with_profile;
use job_workbench_rust::domain::profile::load_profile_from_file;
use job_workbench_rust::domain::triage::{
    build_jobs_catalog_from_markdown_with_profile, classify_and_score_with_profile,
};
use job_workbench_rust::domain::types::{
    CatalogCounts, JdIntel, JdIntelRegistry, JobInput, TriageStatus,
};
use job_workbench_rust::domain::url::normalize_seek_url;
use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VectorsRoot {
    today_iso: String,
    url_cases: Vec<UrlCase>,
    location_cases: Vec<LocationCase>,
    score_cases: Vec<ScoreCase>,
    catalog_case: CatalogCase,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UrlCase {
    input: String,
    expected: job_workbench_rust::domain::types::NormalizedUrl,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LocationCase {
    id: String,
    raw_location: String,
    role: String,
    jd_info: Option<JdIntel>,
    expected: job_workbench_rust::domain::types::LocationScore,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScoreCase {
    id: String,
    entry: JobInput,
    jd_info: Option<JdIntel>,
    expected: job_workbench_rust::domain::types::ScoredJob,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogCase {
    pipeline_md: String,
    tracker_md: String,
    jd_intel: CatalogIntelInput,
    expected: CatalogExpected,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogIntelInput {
    by_seek_id: HashMap<String, JdIntel>,
    by_wfa_id: HashMap<String, JdIntel>,
    by_li_id: HashMap<String, JdIntel>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogExpected {
    counts: CatalogCounts,
    jobs: Vec<CatalogExpectedJob>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogExpectedJob {
    id: String,
    sector: job_workbench_rust::domain::types::Sector,
    company: String,
    role: String,
    location: String,
    hills: bool,
    metro_cbd: bool,
    work_type: String,
    salary: String,
    timing: String,
    posted: String,
    closes: String,
    urgent: bool,
    fresh: bool,
    loc_score: f64,
    fit_score: f64,
    licence_risk: bool,
    rating: f64,
    resume_track: job_workbench_rust::domain::types::ResumeTrack,
    cl_mode: job_workbench_rust::domain::types::ClMode,
    note: String,
    tracker_num: Option<i64>,
    tracker_status: Option<String>,
    links: Vec<job_workbench_rust::domain::types::JobLink>,
}

fn load_vectors() -> VectorsRoot {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let path = manifest_dir.join("../../contracts/fixtures/scoring-vectors.json");
    let raw = fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("Failed reading {}: {e}", path.display()));
    serde_json::from_str(&raw).expect("Failed parsing scoring-vectors.json")
}

#[test]
fn parity_against_scoring_vectors() {
    let v = load_vectors();
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let profile = load_profile_from_file(&manifest_dir.join("../../contracts/fixtures/sydney-nw-profile.json"));

    // 1. urlCases
    for (idx, tc) in v.url_cases.iter().enumerate() {
        let got = normalize_seek_url(&tc.input);
        assert_eq!(got, tc.expected, "urlCase[{idx}] failed for {}", tc.input);
    }

    // 2. locationCases
    for tc in &v.location_cases {
        let got = score_location_with_profile(Some(&tc.raw_location), Some(&tc.role), tc.jd_info.as_ref(), &profile);
        assert_eq!(got, tc.expected, "locationCase[{}] failed", tc.id);
    }

    // 3. scoreCases (covers fitScore, licenceRisk, sector, resumeTrack, clMode, rating, salary, timing, urgent, fresh, note)
    for tc in &v.score_cases {
        let got = classify_and_score_with_profile(&tc.entry, Some(&v.today_iso), tc.jd_info.as_ref(), &profile);
        assert_eq!(got, tc.expected, "scoreCase[{}] failed", tc.id);
    }

    // 4. catalogCase
    let reg = JdIntelRegistry {
        by_seek_id: v.catalog_case.jd_intel.by_seek_id,
        by_wfa_id: v.catalog_case.jd_intel.by_wfa_id,
        by_li_id: v.catalog_case.jd_intel.by_li_id,
    };
    let cat = build_jobs_catalog_from_markdown_with_profile(
        &v.catalog_case.pipeline_md,
        &v.catalog_case.tracker_md,
        Some(&v.today_iso),
        Some(&reg),
        &profile,
    );
    assert_eq!(cat.counts, v.catalog_case.expected.counts, "catalogCase.counts");
    assert_eq!(cat.jobs.len(), v.catalog_case.expected.jobs.len(), "catalogCase.jobs.len()");
    for (got, exp) in cat.jobs.iter().zip(v.catalog_case.expected.jobs.iter()) {
        assert_eq!(got.id, exp.id);
        assert_eq!(got.sector, exp.sector);
        assert_eq!(got.company, exp.company);
        assert_eq!(got.role, exp.role);
        assert_eq!(got.location, exp.location);
        assert_eq!(got.hills, exp.hills);
        assert_eq!(got.metro_cbd, exp.metro_cbd);
        assert_eq!(got.work_type, exp.work_type);
        assert_eq!(got.salary, exp.salary);
        assert_eq!(got.timing, exp.timing);
        assert_eq!(got.posted, exp.posted);
        assert_eq!(got.closes, exp.closes);
        assert_eq!(got.urgent, exp.urgent);
        assert_eq!(got.fresh, exp.fresh);
        assert_eq!(got.loc_score, exp.loc_score);
        assert_eq!(got.fit_score, exp.fit_score);
        assert_eq!(got.licence_risk, exp.licence_risk);
        assert_eq!(got.rating, exp.rating);
        assert_eq!(got.resume_track, exp.resume_track);
        assert_eq!(got.cl_mode, exp.cl_mode);
        assert_eq!(got.note, exp.note);
        assert_eq!(got.triage_status, TriageStatus::Todo);
        assert_eq!(got.tracker_num, exp.tracker_num);
        assert_eq!(got.tracker_status, exp.tracker_status);
        assert_eq!(got.links, exp.links);
    }
}
