-- Migration 003: Hospital Departments, Clinician Directory, and Care Protocols
-- Supports clean CRUD operations for clinical administration.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS hospital_departments (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    floor_wing TEXT NOT NULL,
    head_clinician_name TEXT NOT NULL,
    phone_extension TEXT NOT NULL,
    bed_capacity INTEGER NOT NULL DEFAULT 0 CHECK (bed_capacity >= 0),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_departments_code ON hospital_departments (code);

CREATE TABLE IF NOT EXISTS clinician_directory (
    id TEXT PRIMARY KEY,
    employee_code TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('DOCTOR', 'NURSE', 'PHARMACIST', 'LAB_TECH', 'BILLING_ADMIN', 'HOUSEKEEPING')),
    specialty TEXT NOT NULL,
    department_id TEXT REFERENCES hospital_departments(id),
    license_number TEXT NOT NULL,
    contact_email TEXT NOT NULL,
    on_duty INTEGER NOT NULL DEFAULT 1 CHECK (on_duty IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_clinicians_dept ON clinician_directory (department_id, role);

CREATE TABLE IF NOT EXISTS care_protocols (
    id TEXT PRIMARY KEY,
    protocol_code TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    department_id TEXT REFERENCES hospital_departments(id),
    severity_level TEXT NOT NULL CHECK (severity_level IN ('ROUTINE', 'URGENT', 'CRITICAL')),
    summary TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_protocols_dept ON care_protocols (department_id, severity_level);
