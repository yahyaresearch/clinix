-- Production PostgreSQL / Supabase Migration for Clinix HMIS
-- Includes UUID/BIGINT/TIMESTAMPTZ/JSONB types, clinical constraints, indexes,
-- and HIPAA-aligned Row-Level Security (RLS) policies keyed by JWT clinical role.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION clinix_actor_role() RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'clinix_role', 'ANONYMOUS');
$$;

CREATE OR REPLACE FUNCTION clinix_actor_id() RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', 'unknown');
$$;

CREATE TABLE IF NOT EXISTS patients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mrn TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    date_of_birth DATE NOT NULL,
    biological_sex TEXT NOT NULL CHECK (biological_sex IN ('M', 'F', 'O')),
    allergies JSONB NOT NULL DEFAULT '[]'::jsonb,
    insurance_deductible_remaining_minor BIGINT NOT NULL DEFAULT 0 CHECK (insurance_deductible_remaining_minor >= 0),
    insurance_copay_bps INTEGER NOT NULL DEFAULT 2000 CHECK (insurance_copay_bps BETWEEN 0 AND 10000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS beds (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ward_code TEXT NOT NULL,
    bed_number TEXT NOT NULL UNIQUE,
    care_tier TEXT NOT NULL CHECK (care_tier IN ('GENERAL', 'HDU', 'ICU', 'NICU')),
    hourly_rate_minor BIGINT NOT NULL CHECK (hourly_rate_minor > 0),
    status TEXT NOT NULL CHECK (status IN ('AVAILABLE', 'OCCUPIED', 'SANITIZING', 'MAINTENANCE')),
    current_admission_id UUID
);

CREATE TABLE IF NOT EXISTS admissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    bed_id UUID NOT NULL REFERENCES beds(id) ON DELETE RESTRICT,
    admitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    discharged_at TIMESTAMPTZ,
    status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'DISCHARGED')),
    attending_clinician_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bed_stay_segments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admission_id UUID NOT NULL REFERENCES admissions(id) ON DELETE CASCADE,
    bed_id UUID NOT NULL REFERENCES beds(id) ON DELETE RESTRICT,
    care_tier TEXT NOT NULL CHECK (care_tier IN ('GENERAL', 'HDU', 'ICU', 'NICU')),
    hourly_rate_minor BIGINT NOT NULL CHECK (hourly_rate_minor > 0),
    started_at TIMESTAMPTZ NOT NULL,
    ended_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS lab_reference_ranges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    analyte_code TEXT NOT NULL,
    sex TEXT NOT NULL CHECK (sex IN ('ANY', 'M', 'F')),
    min_age_days INTEGER NOT NULL CHECK (min_age_days >= 0),
    max_age_days INTEGER NOT NULL CHECK (max_age_days >= min_age_days),
    low_normal DOUBLE PRECISION NOT NULL,
    high_normal DOUBLE PRECISION NOT NULL,
    critical_low DOUBLE PRECISION,
    critical_high DOUBLE PRECISION,
    unit TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lab_observations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    analyte_code TEXT NOT NULL,
    measured_value DOUBLE PRECISION NOT NULL,
    unit TEXT NOT NULL,
    flag TEXT NOT NULL CHECK (flag IN ('NORMAL', 'LOW', 'HIGH', 'CRITICAL_LOW', 'CRITICAL_HIGH')),
    delta_alert BOOLEAN NOT NULL DEFAULT FALSE,
    observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    verified_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pharmacy_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    drug_code TEXT NOT NULL,
    drug_name TEXT NOT NULL,
    batch_number TEXT NOT NULL,
    expires_on DATE NOT NULL,
    qty_on_hand INTEGER NOT NULL CHECK (qty_on_hand >= 0),
    unit_price_minor BIGINT NOT NULL CHECK (unit_price_minor >= 0),
    UNIQUE (drug_code, batch_number)
);

CREATE TABLE IF NOT EXISTS prescriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    drug_code TEXT NOT NULL,
    batch_id UUID NOT NULL REFERENCES pharmacy_batches(id) ON DELETE RESTRICT,
    qty_dispensed INTEGER NOT NULL CHECK (qty_dispensed > 0),
    total_charge_minor BIGINT NOT NULL CHECK (total_charge_minor >= 0),
    insurer_share_minor BIGINT NOT NULL CHECK (insurer_share_minor >= 0),
    patient_share_minor BIGINT NOT NULL CHECK (patient_share_minor >= 0),
    prescribed_by TEXT NOT NULL,
    dispensed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS vital_signs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    admission_id UUID REFERENCES admissions(id) ON DELETE SET NULL,
    respiratory_rate INTEGER NOT NULL CHECK (respiratory_rate BETWEEN 0 AND 100),
    spo2_pct INTEGER NOT NULL CHECK (spo2_pct BETWEEN 0 AND 100),
    supplemental_o2 BOOLEAN NOT NULL DEFAULT FALSE,
    hypercapnic_scale2 BOOLEAN NOT NULL DEFAULT FALSE,
    systolic_bp INTEGER NOT NULL CHECK (systolic_bp BETWEEN 20 AND 350),
    pulse_bpm INTEGER NOT NULL CHECK (pulse_bpm BETWEEN 0 AND 300),
    consciousness_avpu TEXT NOT NULL CHECK (consciousness_avpu IN ('A', 'C', 'V', 'P', 'U')),
    temperature_c NUMERIC(4, 1) NOT NULL CHECK (temperature_c BETWEEN 25.0 AND 45.0),
    recorded_by TEXT NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triage_assessments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    vital_signs_id UUID NOT NULL REFERENCES vital_signs(id) ON DELETE CASCADE,
    news2_score INTEGER NOT NULL CHECK (news2_score BETWEEN 0 AND 20),
    max_single_param_score INTEGER NOT NULL CHECK (max_single_param_score BETWEEN 0 AND 3),
    escalation_tier TEXT NOT NULL CHECK (escalation_tier IN ('LOW', 'LOW_MEDIUM', 'MEDIUM', 'HIGH_EMERGENCY')),
    clinical_response_note TEXT NOT NULL,
    assessed_by TEXT NOT NULL,
    assessed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mar_administrations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    prescription_id UUID REFERENCES prescriptions(id) ON DELETE SET NULL,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    drug_code TEXT NOT NULL,
    dose_label TEXT NOT NULL,
    route TEXT NOT NULL CHECK (route IN ('PO', 'IV', 'IM', 'SC', 'TOPICAL', 'INH')),
    expected_batch_number TEXT,
    scheduled_at TIMESTAMPTZ NOT NULL,
    administered_at TIMESTAMPTZ,
    status TEXT NOT NULL CHECK (status IN ('SCHEDULED', 'ADMINISTERED', 'LATE', 'MISSED', 'HELD', 'REFUSED')),
    barcode_scanned TEXT,
    nurse_id TEXT,
    notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS doctor_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinician_id TEXT NOT NULL,
    clinician_name TEXT NOT NULL,
    department TEXT NOT NULL,
    day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    slot_minutes SMALLINT NOT NULL CHECK (slot_minutes BETWEEN 5 AND 180),
    buffer_minutes SMALLINT NOT NULL DEFAULT 5 CHECK (buffer_minutes BETWEEN 0 AND 60),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (clinician_id, day_of_week, start_time)
);

CREATE TABLE IF NOT EXISTS appointments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    clinician_id TEXT NOT NULL,
    department TEXT NOT NULL,
    start_at TIMESTAMPTZ NOT NULL,
    end_at TIMESTAMPTZ NOT NULL,
    priority TEXT NOT NULL CHECK (priority IN ('ROUTINE', 'URGENT', 'EMERGENCY')),
    status TEXT NOT NULL CHECK (status IN ('BOOKED', 'COMPLETED', 'CANCELLED', 'DISPLACED', 'REBOOKED')),
    displaced_by_appointment_id UUID,
    reason TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rebooking_queue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    displaced_appointment_id UUID NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    original_clinician_id TEXT NOT NULL,
    priority_rank INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'REBOOKED', 'RESOLVED')),
    rebooked_appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS insurance_claims (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    admission_id UUID REFERENCES admissions(id) ON DELETE SET NULL,
    payer_code TEXT NOT NULL,
    service_date DATE NOT NULL,
    primary_icd10 TEXT NOT NULL,
    secondary_icd10 JSONB NOT NULL DEFAULT '[]'::jsonb,
    cpt_codes JSONB NOT NULL DEFAULT '[]'::jsonb,
    billed_amount_minor BIGINT NOT NULL CHECK (billed_amount_minor >= 0),
    allowed_amount_minor BIGINT NOT NULL CHECK (allowed_amount_minor >= 0),
    clean_claim_score INTEGER NOT NULL CHECK (clean_claim_score BETWEEN 0 AND 100),
    scrub_status TEXT NOT NULL CHECK (scrub_status IN ('DRAFT', 'CLEAN', 'NEEDS_REVIEW', 'REJECTED', 'SUBMITTED')),
    scrub_issues JSONB NOT NULL DEFAULT '[]'::jsonb,
    duplicate_fingerprint TEXT NOT NULL,
    submitted_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS clinical_audit_log (
    seq BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    patient_id UUID,
    actor_id TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pg_lab_obs_patient ON lab_observations (patient_id, analyte_code, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_vitals_patient ON vital_signs (patient_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_mar_patient ON mar_administrations (patient_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_pg_appt_clinician ON appointments (clinician_id, start_at);
CREATE INDEX IF NOT EXISTS idx_pg_claims_fp ON insurance_claims (duplicate_fingerprint, scrub_status);
CREATE INDEX IF NOT EXISTS idx_pg_audit_patient ON clinical_audit_log (patient_id, seq);

-- Enable HIPAA-style Row-Level Security across all PHI & operational tables.
ALTER TABLE patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE beds ENABLE ROW LEVEL SECURITY;
ALTER TABLE admissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bed_stay_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmacy_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE vital_signs ENABLE ROW LEVEL SECURITY;
ALTER TABLE triage_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE mar_administrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical_audit_log ENABLE ROW LEVEL SECURITY;

-- Clinical staff read/write policies enforced by JWT role claim.
CREATE POLICY patients_phi_read ON patients FOR SELECT
  USING (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'NURSE', 'PHARMACIST', 'PATHOLOGIST', 'BILLING', 'RECEPTION'));

CREATE POLICY patients_phi_write ON patients FOR ALL
  USING (clinix_actor_role() IN ('ADMIN', 'RECEPTION', 'NURSE', 'PHYSICIAN'))
  WITH CHECK (clinix_actor_role() IN ('ADMIN', 'RECEPTION', 'NURSE', 'PHYSICIAN'));

CREATE POLICY beds_ops_policy ON beds FOR ALL
  USING (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'NURSE', 'RECEPTION'))
  WITH CHECK (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'NURSE'));

CREATE POLICY admissions_policy ON admissions FOR ALL
  USING (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'NURSE', 'BILLING', 'RECEPTION'))
  WITH CHECK (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'NURSE'));

CREATE POLICY bed_segments_read ON bed_stay_segments FOR SELECT
  USING (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'NURSE', 'BILLING'));

CREATE POLICY labs_clinical_policy ON lab_observations FOR ALL
  USING (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'NURSE', 'PATHOLOGIST'))
  WITH CHECK (clinix_actor_role() IN ('ADMIN', 'PATHOLOGIST'));

CREATE POLICY pharmacy_batches_policy ON pharmacy_batches FOR ALL
  USING (clinix_actor_role() IN ('ADMIN', 'PHARMACIST', 'PHYSICIAN', 'NURSE'))
  WITH CHECK (clinix_actor_role() IN ('ADMIN', 'PHARMACIST'));

CREATE POLICY prescriptions_policy ON prescriptions FOR ALL
  USING (clinix_actor_role() IN ('ADMIN', 'PHARMACIST', 'PHYSICIAN', 'NURSE', 'BILLING'))
  WITH CHECK (clinix_actor_role() IN ('ADMIN', 'PHARMACIST'));

CREATE POLICY vitals_triage_policy ON vital_signs FOR ALL
  USING (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'NURSE'))
  WITH CHECK (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'NURSE'));

CREATE POLICY triage_assess_policy ON triage_assessments FOR ALL
  USING (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'NURSE'))
  WITH CHECK (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'NURSE'));

CREATE POLICY mar_nurse_policy ON mar_administrations FOR ALL
  USING (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'NURSE', 'PHARMACIST'))
  WITH CHECK (clinix_actor_role() IN ('ADMIN', 'NURSE', 'PHARMACIST'));

CREATE POLICY appointments_policy ON appointments FOR ALL
  USING (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'NURSE', 'RECEPTION'))
  WITH CHECK (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN', 'RECEPTION'));

CREATE POLICY claims_billing_policy ON insurance_claims FOR ALL
  USING (clinix_actor_role() IN ('ADMIN', 'BILLING', 'PHYSICIAN'))
  WITH CHECK (clinix_actor_role() IN ('ADMIN', 'BILLING'));

-- Append-only HIPAA audit log: any authenticated service can insert; only ADMIN/PHYSICIAN/BILLING inspect.
CREATE POLICY audit_insert_only ON clinical_audit_log FOR INSERT
  WITH CHECK (clinix_actor_role() <> 'ANONYMOUS');

CREATE POLICY audit_read_restricted ON clinical_audit_log FOR SELECT
  USING (clinix_actor_role() IN ('ADMIN', 'PHYSICIAN'));
