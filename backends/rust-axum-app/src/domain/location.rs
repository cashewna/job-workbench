use crate::domain::profile::{CompiledProfile, default_example_profile};
use crate::domain::types::{JdIntel, LocationScore};
use regex::Regex;
use std::sync::LazyLock;

static REMOTE_EXACT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^remote$").unwrap());

pub fn score_location(
    raw_location: Option<&str>,
    role: Option<&str>,
    jd_info: Option<&JdIntel>,
) -> LocationScore {
    score_location_with_profile(raw_location, role, jd_info, default_example_profile())
}

pub fn score_location_with_profile(
    raw_location: Option<&str>,
    role: Option<&str>,
    jd_info: Option<&JdIntel>,
    profile: &CompiledProfile,
) -> LocationScore {
    let cfg = &profile.location;
    let mut jd_parts: Vec<&str> = Vec::new();
    if let Some(info) = jd_info {
        if let Some(ref v) = info.resolved_location && !v.is_empty() {
            jd_parts.push(v);
        }
        if let Some(ref v) = info.location_label && !v.is_empty() {
            jd_parts.push(v);
        }
        if let Some(ref v) = info.teaser && !v.is_empty() {
            jd_parts.push(v);
        }
        if let Some(ref bullets) = info.bullet_points {
            for b in bullets {
                if !b.is_empty() {
                    jd_parts.push(b);
                }
            }
        }
        if let Some(ref v) = info.jd_summary && !v.is_empty() {
            jd_parts.push(v);
        }
    }
    let jd_text = jd_parts.join(" ");

    let trimmed_raw = raw_location.map(str::trim).unwrap_or("");
    let mut resolved_location = if trimmed_raw.is_empty() {
        cfg.default_location.clone()
    } else {
        trimmed_raw.to_string()
    };

    if let Some(info) = jd_info
        && let Some(ref rloc) = info.resolved_location
        && !rloc.is_empty()
    {
        resolved_location = rloc.clone();
    } else if cfg.generic_city_pattern.is_match(&resolved_location) {
        let probe = format!("{} {}", role.unwrap_or(""), jd_text);
        let arr = jd_info
            .and_then(|j| j.work_arrangement.as_deref())
            .unwrap_or("");
        let mut matched_hint = false;
        for hint in &cfg.generic_suburb_hints {
            if hint.pattern.is_match(&probe) {
                resolved_location = hint.resolved.clone();
                matched_hint = true;
                break;
            }
        }
        if !matched_hint && REMOTE_EXACT.is_match(arr) {
            resolved_location = cfg.remote_resolved_label.clone();
        }
    }

    let loc_lower = resolved_location.to_lowercase();
    let role_lower = role.unwrap_or("").to_lowercase();
    let combined = format!("{loc_lower} {role_lower}");
    let work_arr = jd_info
        .and_then(|j| j.work_arrangement.as_deref())
        .unwrap_or("");

    let mut loc_score = cfg.default_score;
    let mut hills = false;
    let mut metro_cbd = false;
    let mut transit_note = String::new();
    let mut matched = false;

    for tier in &cfg.tiers {
        if tier.kind == "remote" {
            let is_remote = cfg.remote_work_pattern.is_match(&loc_lower)
                || (REMOTE_EXACT.is_match(work_arr)
                    && !cfg.remote_onsite_conflict_pattern.is_match(&jd_text));
            if is_remote {
                loc_score = tier.score;
                hills = tier.local_zone;
                metro_cbd = tier.direct_transit;
                transit_note = tier.transit_note.clone();
                matched = true;
                break;
            }
        } else if let Some(ref pat) = tier.pattern
            && pat.is_match(&combined)
        {
            if let Some(ref ex) = tier.exclude_pattern
                && ex.is_match(&combined)
            {
                continue;
            }
            loc_score = tier.score;
            hills = tier.local_zone;
            metro_cbd = tier.direct_transit;
            transit_note = tier.transit_note.clone();
            matched = true;
            break;
        }
    }

    if !matched && cfg.fallback_city_pattern.is_match(&loc_lower) {
        loc_score = cfg.fallback_city_score;
        hills = cfg.fallback_city_local_zone;
        metro_cbd = cfg.fallback_city_direct_transit;
        transit_note = cfg.fallback_city_note.clone();
    }

    LocationScore {
        resolved_location,
        loc_score,
        hills,
        metro_cbd,
        transit_note,
    }
}
