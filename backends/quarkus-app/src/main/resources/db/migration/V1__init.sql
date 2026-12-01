-- Shared SQLite schema for job-workbench (Flyway-compatible, transactional DDL only).
-- Connection-level pragmas (journal_mode=WAL, foreign_keys=ON, busy_timeout=5000,
-- synchronous=NORMAL) are applied by each runtime outside Flyway transactions.

CREATE TABLE jobs (
    id              TEXT PRIMARY KEY,
    portal          TEXT NOT NULL,
    external_id     TEXT,
    canonical_url   TEXT NOT NULL UNIQUE,
    company         TEXT NOT NULL,
    role            TEXT NOT NULL,
    location_raw    TEXT NOT NULL DEFAULT 'Sydney NSW',
    work_type       TEXT NOT NULL DEFAULT 'Not specified',
    posted_date     TEXT NOT NULL DEFAULT '',
    closes_date     TEXT NOT NULL DEFAULT '',
    raw_meta        TEXT NOT NULL DEFAULT '',
    triage_status   TEXT NOT NULL DEFAULT 'Todo' CHECK (triage_status IN ('Todo', 'Saved', 'Skip')),
    pipeline_stage  TEXT NOT NULL DEFAULT 'Pending' CHECK (pipeline_stage IN ('Pending', 'Processed')),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE UNIQUE INDEX ux_jobs_portal_external_id
    ON jobs(portal, external_id)
    WHERE external_id IS NOT NULL;

CREATE INDEX idx_jobs_triage_stage
    ON jobs(triage_status, pipeline_stage);

CREATE INDEX idx_jobs_posted_date
    ON jobs(posted_date DESC);

CREATE TABLE job_links (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id      TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    portal      TEXT NOT NULL,
    label       TEXT NOT NULL,
    url         TEXT NOT NULL UNIQUE,
    created_at  TEXT NOT NULL
);

CREATE INDEX idx_job_links_job_id
    ON job_links(job_id);

CREATE TABLE job_intel (
    job_id              TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
    salary_label        TEXT NOT NULL DEFAULT '',
    teaser              TEXT NOT NULL DEFAULT '',
    bullet_points_json  TEXT NOT NULL DEFAULT '[]',
    classification      TEXT NOT NULL DEFAULT '',
    subclassification   TEXT NOT NULL DEFAULT '',
    work_arrangement    TEXT NOT NULL DEFAULT '',
    location_label      TEXT NOT NULL DEFAULT '',
    resolved_loc_ovr    TEXT,
    fit_score_ovr       REAL,
    oferta_score        REAL,
    jd_summary          TEXT NOT NULL DEFAULT '',
    closed              INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1)),
    licence_risk_ovr    INTEGER CHECK (licence_risk_ovr IS NULL OR licence_risk_ovr IN (0, 1)),
    source              TEXT NOT NULL DEFAULT '',
    updated_at          TEXT NOT NULL
);

CREATE TABLE applications (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id          TEXT REFERENCES jobs(id) ON DELETE SET NULL,
    applied_date    TEXT NOT NULL,
    company         TEXT NOT NULL,
    role            TEXT NOT NULL,
    score_label     TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL DEFAULT 'Applied',
    via             TEXT NOT NULL DEFAULT '',
    url             TEXT NOT NULL DEFAULT '',
    notes           TEXT NOT NULL DEFAULT '',
    pdf_status      TEXT NOT NULL DEFAULT '',
    report_ref      TEXT NOT NULL DEFAULT '',
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE INDEX idx_applications_applied_date
    ON applications(applied_date DESC);

CREATE INDEX idx_applications_job_id
    ON applications(job_id);

CREATE TABLE status_events (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    application_id  INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    event_date      TEXT NOT NULL,
    from_status     TEXT NOT NULL DEFAULT '',
    to_status       TEXT NOT NULL,
    source          TEXT NOT NULL DEFAULT 'workbench',
    note            TEXT NOT NULL DEFAULT '',
    created_at      TEXT NOT NULL
);

CREATE INDEX idx_status_events_app_id
    ON status_events(application_id);

CREATE TABLE evidence_files (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    application_id   INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    filename         TEXT NOT NULL,
    storage_rel_path TEXT NOT NULL UNIQUE,
    mime_type        TEXT NOT NULL,
    size_bytes       INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 3145728),
    sha256           TEXT NOT NULL,
    created_at       TEXT NOT NULL,
    UNIQUE(application_id, filename)
);

CREATE INDEX idx_evidence_application_id
    ON evidence_files(application_id);

CREATE TABLE scrape_runs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    portal          TEXT NOT NULL,
    since_days      INTEGER NOT NULL,
    dry_run         INTEGER NOT NULL DEFAULT 0 CHECK (dry_run IN (0, 1)),
    status          TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'timeout')),
    fetched_count   INTEGER NOT NULL DEFAULT 0,
    added_count     INTEGER NOT NULL DEFAULT 0,
    duplicate_count INTEGER NOT NULL DEFAULT 0,
    error_message   TEXT NOT NULL DEFAULT '',
    started_at      TEXT NOT NULL,
    finished_at     TEXT
);
