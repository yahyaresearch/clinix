-- Migration 002: Triage (NEWS2), e-MAR administrations, doctor schedules & appointments,
-- emergency displacement rebooking queue, and insurance claims scrubbing.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS vital_signs (
    id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES patients(id),
    admission_id TEXT REFERENCES admissions(id),
    respiratory_rate INTEGER NOT NULL CHECK (respiratory_rate BETWEEN 0 AND 100),
    spo2_pct INTEGER NOT NULL CHECK (spo2_pct BETWEEN 0 AND 100),
    supplemental_o2 INTEGER NOT NULL DEFAULT 0 CHECK (supplemental_o2 IN (0, 1)),
    hypercapnic_scale2 INTEGER NOT NULL DEFAULT 0 CHECK (hypercapnic_scale2 IN (0, 1)),
    systolic_bp INTEGER NOT NULL CHECK (systolic_bp BETWEEN 20 AND 350),
    pulse_bpm INTEGER NOT NULL CHECK (pulse_bpm BETWEEN 0 AND 300),
    consciousness_avpu TEXT NOT NULL CHECK (consciousness_avpu IN ('A', 'C', 'V', 'P', 'U')),
    temperature_c REAL NOT NULL CHECK (temperature_c BETWEEN 25.0 AND 45.0),
    recorded_by TEXT NOT NULL,
    recorded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_vitals_patient ON vital_signs (patient_id, recorded_at);

CREATE TABLE IF NOT EXISTS triage_assessments (
    id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES patients(id),
    vital_signs_id TEXT NOT NULL REFERENCES vital_signs(id),
    news2_score INTEGER NOT NULL CHECK (news2_score BETWEEN 0 AND 20),
    max_single_param_score INTEGER NOT NULL CHECK (max_single_param_score BETWEEN 0 AND 3),
    escalation_tier TEXT NOT NULL CHECK (escalation_tier IN ('LOW', 'LOW_MEDIUM', 'MEDIUM', 'HIGH_EMERGENCY')),
    clinical_response_note TEXT NOT NULL,
    assessed_by TEXT NOT NULL,
    assessed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_triage_patient ON triage_assessments (patient_id, assessed_at);

CREATE TABLE IF NOT EXISTS mar_administrations (
    id TEXT PRIMARY KEY,
    prescription_id TEXT REFERENCES prescriptions(id),
    patient_id TEXT NOT NULL REFERENCES patients(id),
    drug_code TEXT NOT NULL,
    dose_label TEXT NOT NULL,
    route TEXT NOT NULL CHECK (route IN ('PO', 'IV', 'IM', 'SC', 'TOPICAL', 'INH')),
    expected_batch_number TEXT,
    scheduled_at TEXT NOT NULL,
    administered_at TEXT,
    status TEXT NOT NULL CHECK (status IN ('SCHEDULED', 'ADMINISTERED', 'LATE', 'MISSED', 'HELD', 'REFUSED')),
    barcode_scanned TEXT,
    nurse_id TEXT,
    notes TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_mar_patient_sched ON mar_administrations (patient_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_mar_status ON mar_administrations (status, scheduled_at);

CREATE TABLE IF NOT EXISTS doctor_schedules (
    id TEXT PRIMARY KEY,
    clinician_id TEXT NOT NULL,
    clinician_name TEXT NOT NULL,
    department TEXT NOT NULL,
    day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    slot_minutes INTEGER NOT NULL CHECK (slot_minutes BETWEEN 5 AND 180),
    buffer_minutes INTEGER NOT NULL DEFAULT 5 CHECK (buffer_minutes BETWEEN 0 AND 60),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    UNIQUE (clinician_id, day_of_week, start_time)
);

CREATE TABLE IF NOT EXISTS appointments (
    id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES patients(id),
    clinician_id TEXT NOT NULL,
    department TEXT NOT NULL,
    start_at TEXT NOT NULL,
    end_at TEXT NOT NULL,
    priority TEXT NOT NULL CHECK (priority IN ('ROUTINE', 'URGENT', 'EMERGENCY')),
    status TEXT NOT NULL CHECK (status IN ('BOOKED', 'COMPLETED', 'CANCELLED', 'DISPLACED', 'REBOOKED')),
    displaced_by_appointment_id TEXT,
    reason TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_appt_clinician_time ON appointments (clinician_id, start_at, status);
CREATE INDEX IF NOT EXISTS idx_appt_patient ON appointments (patient_id, start_at);

CREATE TABLE IF NOT EXISTS rebooking_queue (
    id TEXT PRIMARY KEY,
    displaced_appointment_id TEXT NOT NULL REFERENCES appointments(id),
    patient_id TEXT NOT NULL REFERENCES patients(id),
    original_clinician_id TEXT NOT NULL,
    priority_rank INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'REBOOKED', 'RESOLVED')),
    rebooked_appointment_id TEXT REFERENCES appointments(id),
    created_at TEXT NOT NULL,
    resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS insurance_claims (
    id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES patients(id),
    admission_id TEXT REFERENCES admissions(id),
    payer_code TEXT NOT NULL,
    service_date TEXT NOT NULL,
    primary_icd10 TEXT NOT NULL,
    secondary_icd10_json TEXT NOT NULL DEFAULT '[]',
    cpt_codes_json TEXT NOT NULL DEFAULT '[]',
    billed_amount_minor INTEGER NOT NULL CHECK (billed_amount_minor >= 0),
    allowed_amount_minor INTEGER NOT NULL CHECK (allowed_amount_minor >= 0),
    clean_claim_score INTEGER NOT NULL CHECK (clean_claim_score BETWEEN 0 AND 100),
    scrub_status TEXT NOT NULL CHECK (scrub_status IN ('DRAFT', 'CLEAN', 'NEEDS_REVIEW', 'REJECTED', 'SUBMITTED')),
    scrub_issues_json TEXT NOT NULL DEFAULT '[]',
    duplicate_fingerprint TEXT NOT NULL,
    submitted_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_claims_patient ON insurance_claims (patient_id, service_date);
CREATE INDEX IF NOT EXISTS idx_claims_fingerprint ON insurance_claims (duplicate_fingerprint, scrub_status);
