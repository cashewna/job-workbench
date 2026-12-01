use crate::domain::profile::{ReportPreset, default_example_profile};
use crate::domain::types::EffortReportInput;
use chrono::NaiveDate;
use regex::Regex;
use std::sync::LazyLock;

pub const MAX_WORKFORCE_BYTES: usize = 3 * 1024 * 1024;
static ESCAPE_SPECIALS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"([#$*_<>@\[\]`~])").unwrap());

pub fn escape_typst(value: &str) -> String {
    if value.is_empty() {
        return String::new();
    }
    let normalized = value.replace("\r\n", "\n").replace('\r', "\n").replace('\\', "\\\\");
    let escaped = ESCAPE_SPECIALS.replace_all(&normalized, "\\$1");
    escaped.replace("//", "\\/\\/")
}

fn typst_str(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

fn break_url_for_table(url: &str) -> String {
    escape_typst(url)
        .replace('.', ".\u{200B}")
        .replace('/', "/\u{200B}")
}

fn is_image_file(filename: &str) -> bool {
    let lower = filename.to_lowercase();
    lower.ends_with(".jpg") || lower.ends_with(".jpeg") || lower.ends_with(".png")
}

pub fn default_month_period(today_iso: &str) -> (String, String) {
    let parts: Vec<&str> = today_iso.split('-').collect();
    if parts.len() >= 2
        && let (Ok(y), Ok(m)) = (parts[0].parse::<i32>(), parts[1].parse::<u32>())
    {
        let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
        if let Some(next_first) = NaiveDate::from_ymd_opt(ny, nm, 1)
            && let Some(last) = next_first.pred_opt()
        {
            return (
                format!("{:04}-{:02}-01", y, m),
                last.format("%Y-%m-%d").to_string(),
            );
        }
    }
    (today_iso.to_string(), today_iso.to_string())
}

pub fn build_effort_typst_source(
    report: &EffortReportInput,
    include_images: bool,
    candidate_name: &str,
    candidate_contact: &str,
) -> String {
    build_effort_typst_source_with_preset(
        report,
        include_images,
        candidate_name,
        candidate_contact,
        &default_example_profile().report_preset,
    )
}

pub fn build_effort_typst_source_with_preset(
    report: &EffortReportInput,
    include_images: bool,
    candidate_name: &str,
    candidate_contact: &str,
    preset: &ReportPreset,
) -> String {
    let def = default_example_profile();
    let def_contact = def.candidate.formatted_contact();
    let name = if candidate_name.trim().is_empty() {
        def.candidate.full_name.as_str()
    } else {
        candidate_name.trim()
    };
    let contact = if candidate_contact.trim().is_empty() {
        def_contact.as_str()
    } else {
        candidate_contact.trim()
    };
    let region = if preset.locale_region.trim().is_empty() {
        "US"
    } else {
        preset.locale_region.trim()
    };

    let mut lines: Vec<String> = Vec::new();
    let doc_title = format!("{} ({} to {})", preset.document_title_prefix, report.from, report.to);
    lines.push(format!(
        "#set document(title: {}, author: {})",
        typst_str(&doc_title),
        typst_str(name)
    ));
    lines.push("#set page(paper: \"a4\", margin: (x: 15mm, y: 15mm), footer: [".to_string());
    lines.push("  #set text(size: 7.5pt, fill: rgb(\"#475569\"))".to_string());
    lines.push("  #grid(columns: (1fr, auto),".to_string());
    lines.push(format!(
        "    [Generated on {} · {}],",
        escape_typst(&report.generated_on),
        escape_typst(&preset.footer_label)
    ));
    lines.push("    [Page #context counter(page).display(\"1 of 1\", both: true)],".to_string());
    lines.push("  )".to_string());
    lines.push("])".to_string());
    lines.push(format!(
        "#set text(font: \"Adwaita Sans\", size: 9pt, fill: rgb(\"#0f172a\"), lang: \"en\", region: {})",
        typst_str(region)
    ));
    lines.push("#set par(leading: 0.55em)".to_string());
    lines.push(String::new());
    lines.push("#let ink = rgb(\"#0f172a\")".to_string());
    lines.push("#let muted = rgb(\"#475569\")".to_string());
    lines.push("#let accent = rgb(\"#1d4e89\")".to_string());
    lines.push("#let border = rgb(\"#cbd5e1\")".to_string());
    lines.push("#let soft = rgb(\"#f1f5f9\")".to_string());
    lines.push(String::new());
    lines.push("#grid(columns: (1fr, auto), align: (left + bottom, right + bottom),".to_string());
    lines.push("  [".to_string());
    lines.push(format!(
        "    #text(size: 16pt, weight: \"bold\", fill: accent)[{}]",
        escape_typst(&preset.heading)
    ));
    lines.push("    #v(2pt)".to_string());
    lines.push(format!(
        "    #text(size: 9.5pt, fill: muted)[*Candidate:* {} · {}]",
        escape_typst(name),
        escape_typst(contact)
    ));
    lines.push("  ],".to_string());
    lines.push("  [".to_string());
    lines.push("    #box(fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: (x: 9pt, y: 6pt))[".to_string());
    lines.push("      #set text(size: 8.5pt)".to_string());
    lines.push("      *Reporting Period* \\ ".to_string());
    lines.push(format!(
        "      #text(font: \"Adwaita Mono\", size: 8.5pt)[{} to {}]",
        escape_typst(&report.from),
        escape_typst(&report.to)
    ));
    lines.push("    ]".to_string());
    lines.push("  ],".to_string());
    lines.push(")".to_string());
    lines.push("#v(8pt)".to_string());
    lines.push("#grid(columns: (1fr, 1fr, 1fr), gutter: 8pt,".to_string());
    lines.push("  box(width: 100%, fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: 8pt)[".to_string());
    lines.push("    #text(size: 7.5pt, fill: muted)[Number of applications] \\ ".to_string());
    lines.push(format!(
        "    #text(size: 14pt, weight: \"bold\", fill: accent)[{}]",
        report.total
    ));
    lines.push("  ],".to_string());
    lines.push("  box(width: 100%, fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: 8pt)[".to_string());
    lines.push("    #text(size: 7.5pt, fill: muted)[Applications with evidence] \\ ".to_string());
    lines.push(format!(
        "    #text(size: 14pt, weight: \"bold\", fill: rgb(\"#15803d\"))[{}]",
        report.with_evidence
    ));
    lines.push("  ],".to_string());
    lines.push("  box(width: 100%, fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: 8pt)[".to_string());
    lines.push("    #text(size: 7.5pt, fill: muted)[Missing evidence] \\ ".to_string());
    let miss_color = if report.missing_evidence > 0 {
        "rgb(\"#b45309\")"
    } else {
        "rgb(\"#475569\")"
    };
    lines.push(format!(
        "    #text(size: 14pt, weight: \"bold\", fill: {miss_color})[{}]",
        report.missing_evidence
    ));
    lines.push("  ],".to_string());
    lines.push(")".to_string());
    lines.push("#v(10pt)".to_string());
    lines.push("#text(size: 11pt, weight: \"bold\", fill: ink)[Submitted Job Applications]".to_string());
    lines.push("#v(4pt)".to_string());

    if report.rows.is_empty() {
        lines.push(format!(
            "#box(width: 100%, fill: soft, stroke: 0.7pt + border, radius: 4pt, inset: 12pt)[No submitted applications recorded in this period ({} to {}).]",
            escape_typst(&report.from),
            escape_typst(&report.to)
        ));
    } else {
        lines.push("#table(".to_string());
        lines.push("  columns: (24pt, 58pt, 0.95fr, 1.5fr, 1.15fr, 1.25fr),".to_string());
        lines.push("  inset: 6pt,".to_string());
        lines.push("  stroke: 0.5pt + border,".to_string());
        lines.push("  fill: (_, y) => if y == 0 { soft } else { none },".to_string());
        lines.push("  align: (left, left, left, left, left, left),".to_string());
        lines.push("  table.header(".to_string());
        lines.push("    [*\\#*], [*Date*], [*Employer*], [*Position*], [*Applied Via / Ref*], [*Evidence Files*],".to_string());
        lines.push("  ),".to_string());

        for row in &report.rows {
            let via_esc = escape_typst(&row.via).replace('.', ".\u{200B}");
            let via_block = if !row.reference.is_empty() && row.reference != "-" && row.reference != "\u{2014}" {
                format!(
                    "[{via_esc} \\ #text(size: 7.5pt, fill: muted)[Ref: {}]]",
                    escape_typst(&row.reference)
                )
            } else {
                format!("[{via_esc}]")
            };
            let ev_block = if !row.evidence_files.is_empty() {
                let joined = row
                    .evidence_files
                    .iter()
                    .map(|f| escape_typst(f))
                    .collect::<Vec<_>>()
                    .join(" \\ ");
                format!("[#text(font: \"Adwaita Mono\", size: 7.2pt)[{joined}]]")
            } else {
                "[#text(fill: muted)[None attached]]".to_string()
            };
            let url_block = if !row.url.is_empty() {
                format!(
                    " \\ #text(font: \"Adwaita Mono\", size: 6.8pt, fill: muted)[{}]",
                    break_url_for_table(&row.url)
                )
            } else {
                String::new()
            };

            lines.push(format!("  [{}],", row.num));
            lines.push(format!(
                "  [#text(font: \"Adwaita Mono\", size: 7.8pt)[{}]],",
                escape_typst(&row.date)
            ));
            lines.push(format!("  [*{}*],", escape_typst(&row.company)));
            lines.push(format!("  [{}{}],", escape_typst(&row.role), url_block));
            lines.push(format!("  {via_block},"));
            lines.push(format!("  {ev_block},"));
        }
        lines.push(")".to_string());
    }

    let any_evidence = report.rows.iter().any(|r| !r.evidence_files.is_empty());
    if include_images && any_evidence {
        lines.push("#v(12pt)".to_string());
        lines.push("#text(size: 11pt, weight: \"bold\", fill: ink)[Supporting Confirmation Screenshots & Attachments]".to_string());

        for row in &report.rows {
            if row.evidence_files.is_empty() {
                continue;
            }
            let image_files: Vec<&String> = row.evidence_files.iter().filter(|f| is_image_file(f)).collect();
            let doc_files: Vec<&str> = row
                .evidence_files
                .iter()
                .filter(|f| !is_image_file(f))
                .map(String::as_str)
                .collect();

            lines.push("#v(8pt)".to_string());
            lines.push("#block(breakable: false)[".to_string());
            lines.push(format!(
                "  #text(size: 10pt, weight: \"bold\", fill: accent)[\\#{} - {} - {}]",
                row.num,
                escape_typst(&row.company),
                escape_typst(&row.role)
            ));
            lines.push("  #h(6pt)".to_string());
            lines.push(format!(
                "  #text(size: 8.5pt, fill: muted)[Applied {}]",
                escape_typst(&row.date)
            ));
            lines.push("]".to_string());

            if !image_files.is_empty() {
                let cols = if image_files.len() == 1 {
                    "(1fr)"
                } else {
                    "(1fr, 1fr)"
                };
                lines.push("#v(4pt)".to_string());
                lines.push(format!("#grid(columns: {cols}, gutter: 8pt,"));
                for img_file in image_files {
                    let typ_path = format!("/data/evidence/{}/{}", row.num, img_file);
                    lines.push("  box(width: 100%, stroke: 0.6pt + border, radius: 4pt, inset: 5pt)[".to_string());
                    lines.push(format!(
                        "    #align(center)[#image({}, width: 100%, height: 92mm, fit: \"contain\")]",
                        typst_str(&typ_path)
                    ));
                    lines.push("    #v(3pt)".to_string());
                    lines.push(format!(
                        "    #align(center)[#text(font: \"Adwaita Mono\", size: 7pt, fill: muted)[{}]]",
                        escape_typst(img_file)
                    ));
                    lines.push("  ],".to_string());
                }
                lines.push(")".to_string());
            }

            if !doc_files.is_empty() {
                lines.push("#v(4pt)".to_string());
                lines.push(format!(
                    "#text(size: 8.5pt, fill: muted)[Additional non-image evidence stored in `data/evidence/{}/` (attach separately if needed): #text(font: \"Adwaita Mono\")[{}]]",
                    row.num,
                    escape_typst(&doc_files.join(", "))
                ));
            }
        }
    }

    format!("{}\n", lines.join("\n"))
}
