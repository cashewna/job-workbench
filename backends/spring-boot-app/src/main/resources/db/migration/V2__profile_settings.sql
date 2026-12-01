-- Runtime profile and UI label overrides (seeded from WORKBENCH_PROFILE_DIR at runtime).
CREATE TABLE IF NOT EXISTS profile_settings (
    id                INTEGER PRIMARY KEY CHECK (id = 1),
    candidate_name    TEXT,
    candidate_contact TEXT,
    home_label        TEXT,
    metro_label       TEXT,
    report_heading    TEXT,
    report_footer     TEXT,
    updated_at        TEXT NOT NULL
);
