use crate::domain::types::{CompBand, CompBandKind};
use regex::{Captures, Regex};
use std::sync::LazyLock;

static TYPO_102K: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\$(\d{5,6})\.0k\b").unwrap());
static DAILY_MATCH: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\$?\s*(\d{3,4}(?:,\d{3})?)\s*(?:[-\u{2013}to]+\s*\$?\s*(\d{3,4}(?:,\d{3})?))?\s*(?:p\.?d\.?|per\s+day|/day)")
        .unwrap()
});
static UP_TO_DAILY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)up\s+to\s+\$\s*(1,\d{3}|\d{3})\b").unwrap());
static DAY_SUPER_CONTRACT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)day|super|contract").unwrap());
static ANNUAL_HINT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)k\b|per\s+year|p\.?a").unwrap());
static K_NUMS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\$\s*(\d{2,3})\s*k\b").unwrap());
static FULL_NUMS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(?:\$|AUD\s*)(\d{2,3},\d{3}|\d{5,6})\b").unwrap());

fn parse_num(s: &str) -> Option<f64> {
    s.replace(',', "").parse::<f64>().ok().filter(|v| v.is_finite())
}

pub fn parse_comp_band(text: Option<&str>) -> CompBand {
    let raw = match text {
        Some(t) if !t.is_empty() => t,
        _ => {
            return CompBand {
                band: CompBandKind::Unknown,
                detail: String::new(),
            };
        }
    };

    let normalized = TYPO_102K.replace_all(raw, |caps: &Captures| format!("${}", &caps[1]));

    let mut max_daily = 0.0_f64;
    for caps in DAILY_MATCH.captures_iter(&normalized) {
        let a = parse_num(&caps[1]).unwrap_or(0.0);
        let b = caps
            .get(2)
            .and_then(|m| parse_num(m.as_str()))
            .unwrap_or(a);
        if b > max_daily {
            max_daily = b;
        }
    }

    if max_daily == 0.0
        && let Some(up_to) = UP_TO_DAILY.captures(&normalized)
        && DAY_SUPER_CONTRACT.is_match(&normalized)
        && !ANNUAL_HINT.is_match(&normalized)
    {
        max_daily = parse_num(&up_to[1]).unwrap_or(0.0);
    }

    if max_daily >= 650.0 {
        return CompBand {
            band: CompBandKind::Senior,
            detail: format!("${}/day", max_daily.round() as i64),
        };
    }
    if max_daily >= 550.0 {
        return CompBand {
            band: CompBandKind::Mid,
            detail: format!("${}/day", max_daily.round() as i64),
        };
    }

    let mut all_annual: Vec<f64> = Vec::new();
    for caps in K_NUMS.captures_iter(&normalized) {
        if let Ok(n) = caps[1].parse::<f64>() {
            all_annual.push(n * 1000.0);
        }
    }
    for caps in FULL_NUMS.captures_iter(&normalized) {
        if let Some(n) = parse_num(&caps[1])
            && (40_000.0..=500_000.0).contains(&n)
        {
            all_annual.push(n);
        }
    }

    if !all_annual.is_empty() {
        let min_annual = all_annual.iter().copied().fold(f64::INFINITY, f64::min);
        let max_annual = all_annual.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        if max_annual >= 135_000.0 || min_annual >= 130_000.0 {
            return CompBand {
                band: CompBandKind::Senior,
                detail: format!("up to ${}k", (max_annual / 1000.0).round() as i64),
            };
        }
        if min_annual >= 112_000.0 || (max_annual >= 125_000.0 && min_annual >= 95_000.0) {
            return CompBand {
                band: CompBandKind::Mid,
                detail: format!("up to ${}k", (max_annual / 1000.0).round() as i64),
            };
        }
        if max_annual <= 115_000.0 {
            return CompBand {
                band: CompBandKind::Junior,
                detail: format!(
                    "${}k-${}k",
                    (min_annual / 1000.0).round() as i64,
                    (max_annual / 1000.0).round() as i64
                ),
            };
        }
    }

    CompBand {
        band: CompBandKind::Unknown,
        detail: String::new(),
    }
}
