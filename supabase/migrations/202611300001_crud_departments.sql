-- Supabase / PostgreSQL Migration: Hospital Departments, Clinician Directory, Care Protocols
-- Includes clean CRUD columns, indexes, and HIPAA-aligned Row-Level Security (RLS) policies.

CREATE TABLE IF NOT EXISTS hospital_departments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    floor_wing TEXT NOT NULL,
    head_clinician_name TEXT NOT NULL,
    phone_extension TEXT NOT NULL,
    bed_capacity INTEGER NOT NULL DEFAULT 0 CHECK (bed_capacity >= 0),
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_departments_code ON hospital_departments (code);

CREATE TABLE IF NOT EXISTS clinician_directory (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_code TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('DOCTOR', 'NURSE', 'PHARMACIST', 'LAB_TECH', 'BILLING_ADMIN', 'HOUSEKEEPING')),
    specialty TEXT NOT NULL,
    department_id UUID REFERENCES hospital_departments(id) ON DELETE SET NULL,
    license_number TEXT NOT NULL,
    contact_email TEXT NOT NULL,
    on_duty BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_clinicians_dept ON clinician_directory (department_id, role);

CREATE TABLE IF NOT EXISTS care_protocols (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    protocol_code TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    department_id UUID REFERENCES hospital_departments(id) ON DELETE SET NULL,
    severity_level TEXT NOT NULL CHECK (severity_level IN ('ROUTINE', 'URGENT', 'CRITICAL')),
    summary TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_protocols_dept ON care_protocols (department_id, severity_level);

ALTER TABLE hospital_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinician_directory ENABLE ROW LEVEL SECURITY;
ALTER TABLE care_protocols ENABLE ROW LEVEL SECURITY;

CREATE POLICY departments_read_authenticated ON hospital_departments
    FOR SELECT USING (clinix_actor_role() <> 'ANONYMOUS');

CREATE POLICY departments_write_admin ON hospital_departments
    FOR ALL USING (clinix_actor_role() IN ('SYSTEM_ADMIN', 'BILLING_ADMIN', 'DOCTOR'))
    WITH CHECK (clinix_actor_role() IN ('SYSTEM_ADMIN', 'BILLING_ADMIN', 'DOCTOR'));

CREATE POLICY clinicians_read_authenticated ON clinician_directory
    FOR SELECT USING (clinix_actor_role() <> 'ANONYMOUS');

CREATE POLICY clinicians_write_admin ON clinician_directory
    FOR ALL USING (clinix_actor_role() IN ('SYSTEM_ADMIN', 'BILLING_ADMIN', 'DOCTOR'))
    WITH CHECK (clinix_actor_role() IN ('SYSTEM_ADMIN', 'BILLING_ADMIN', 'DOCTOR'));

CREATE POLICY protocols_read_authenticated ON care_protocols
    FOR SELECT USING (clinix_actor_role() <> 'ANONYMOUS');

CREATE POLICY protocols_write_clinical ON care_protocols
    FOR ALL USING (clinix_actor_role() IN ('SYSTEM_ADMIN', 'DOCTOR', 'NURSE'))
    WITH CHECK (clinix_actor_role() IN ('SYSTEM_ADMIN', 'DOCTOR', 'NURSE'));
