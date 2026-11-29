-- Schema for clinix HMIS: patient registry, ward/bed state machine,
-- age/sex lab reference flagging, pharmacy dispensing, and clinical access audit logs.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS patients (
    id TEXT PRIMARY KEY,
    mrn TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    date_of_birth TEXT NOT NULL,
    biological_sex TEXT NOT NULL CHECK (biological_sex IN ('M', 'F', 'O')),
    allergies_json TEXT NOT NULL DEFAULT '[]',
    insurance_deductible_remaining_minor INTEGER NOT NULL DEFAULT 0,
    insurance_copay_bps INTEGER NOT NULL DEFAULT 2000,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS beds (
    id TEXT PRIMARY KEY,
    ward_code TEXT NOT NULL,
    bed_number TEXT NOT NULL UNIQUE,
    care_tier TEXT NOT NULL CHECK (care_tier IN ('GENERAL', 'HDU', 'ICU', 'NICU')),
    hourly_rate_minor INTEGER NOT NULL CHECK (hourly_rate_minor > 0),
    status TEXT NOT NULL CHECK (status IN ('AVAILABLE', 'OCCUPIED', 'SANITIZING', 'MAINTENANCE')),
    current_admission_id TEXT
);

CREATE TABLE IF NOT EXISTS admissions (
    id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES patients(id),
    bed_id TEXT NOT NULL REFERENCES beds(id),
    admitted_at TEXT NOT NULL,
    discharged_at TEXT,
    status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'DISCHARGED')),
    attending_clinician_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bed_stay_segments (
    id TEXT PRIMARY KEY,
    admission_id TEXT NOT NULL REFERENCES admissions(id),
    bed_id TEXT NOT NULL REFERENCES beds(id),
    care_tier TEXT NOT NULL,
    hourly_rate_minor INTEGER NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT
);

CREATE TABLE IF NOT EXISTS lab_reference_ranges (
    id TEXT PRIMARY KEY,
    analyte_code TEXT NOT NULL,
    sex TEXT NOT NULL CHECK (sex IN ('ANY', 'M', 'F')),
    min_age_days INTEGER NOT NULL,
    max_age_days INTEGER NOT NULL,
    low_normal REAL NOT NULL,
    high_normal REAL NOT NULL,
    critical_low REAL,
    critical_high REAL,
    unit TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lab_observations (
    id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES patients(id),
    analyte_code TEXT NOT NULL,
    measured_value REAL NOT NULL,
    unit TEXT NOT NULL,
    flag TEXT NOT NULL CHECK (flag IN ('NORMAL', 'LOW', 'HIGH', 'CRITICAL_LOW', 'CRITICAL_HIGH')),
    delta_alert INTEGER NOT NULL DEFAULT 0,
    observed_at TEXT NOT NULL,
    verified_by TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lab_obs_patient ON lab_observations (patient_id, analyte_code, observed_at);

CREATE TABLE IF NOT EXISTS pharmacy_batches (
    id TEXT PRIMARY KEY,
    drug_code TEXT NOT NULL,
    drug_name TEXT NOT NULL,
    batch_number TEXT NOT NULL,
    expires_on TEXT NOT NULL,
    qty_on_hand INTEGER NOT NULL CHECK (qty_on_hand >= 0),
    unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor >= 0),
    UNIQUE (drug_code, batch_number)
);

CREATE TABLE IF NOT EXISTS prescriptions (
    id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES patients(id),
    drug_code TEXT NOT NULL,
    batch_id TEXT NOT NULL REFERENCES pharmacy_batches(id),
    qty_dispensed INTEGER NOT NULL CHECK (qty_dispensed > 0),
    total_charge_minor INTEGER NOT NULL,
    insurer_share_minor INTEGER NOT NULL,
    patient_share_minor INTEGER NOT NULL,
    prescribed_by TEXT NOT NULL,
    dispensed_at TEXT NOT NULL
);

-- HIPAA-aligned clinical audit log recording every read and write of patient PHI,
-- lab sign-offs, bed transfers, and overridden drug warnings.
CREATE TABLE IF NOT EXISTS clinical_audit_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    patient_id TEXT,
    actor_id TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    details_json TEXT NOT NULL,
    recorded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_clinical_audit_patient ON clinical_audit_log (patient_id, seq);

