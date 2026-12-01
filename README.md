# Clinix MedCore HMIS

RBAC Policy-Guarded Clinical Hospital Management Information System (HMIS) built with Node 24 native erasable TypeScript, built-in `node:sqlite`, zero external `node_modules` dependencies, responsive Clinical Portal UI, Electron desktop wrapper, and production PostgreSQL/Supabase RLS schema.

## Core Capabilities

- **RBAC Policy Guard & PHI Audit Interceptor** (`src/policies/rbac_guard.ts`): Enforces strict permission checks across `ADMIN`, `PHYSICIAN`, `NURSE`, `PHARMACIST`, `PATHOLOGIST`, `BILLING`, and `RECEPTION` roles while recording `RBAC_DENY` and `PHI_POLICY_ALLOW` events in `clinical_audit_log`.
- **Inpatient Bed Lifecycle & Hourly Segment Billing** (`src/bed_manager.ts`): Enforces `AVAILABLE -> OCCUPIED -> SANITIZING -> AVAILABLE` transitions with housekeeping lockouts and ceiling-hour multi-tier segment rollups.
- **NEWS2 Deterioration Triage** (`src/services/triage_news2.ts`): Implements Royal College of Physicians NEWS2 scoring (Scale 1 & Scale 2 hypercapnic SpO2) with `LOW`, `LOW_MEDIUM`, `MEDIUM`, and `HIGH_EMERGENCY` clinical escalation tiers.
- **Age/Sex-Stratified Lab Engine** (`src/lab_engine.ts`): Flags `CRITICAL_LOW` / `CRITICAL_HIGH` panic values and longitudinal delta alerts.
- **Pharmacy Dispensing & Nurse e-MAR** (`src/pharmacy.ts`, `src/services/mar_service.ts`): Screens allergies and drug interactions, picks FEFO batches, splits deductible + copay, and validates patient/medication barcodes for e-MAR passes and missed-dose detection.
- **Doctor Slot Scheduler & Emergency Preemption** (`src/services/appointment_scheduler.ts`): Enforces turnaround buffers, preempts routine bookings on `EMERGENCY` overrides, and queues displaced patients for automatic rebooking.
- **Insurance Claims Scrubber** (`src/services/claims_scrubber.ts`): Validates ICD-10-CM syntax, sex-diagnosis coherence, NCCI CPT bundling rules, duplicate claim fingerprints, and clean-claim readiness scoring.

## Running Portal & Tests

```bash
# Run full test suite (domain + RBAC/NEWS2/MAR/Scheduler/Claims + HTTP E2E)
npm test

# Launch local Clinical HMIS Portal (http://127.0.0.1:4310)
npm start

# Launch inside Electron desktop shell (when Electron is installed globally/locally)
npm run electron
```

## Database Schemas

- SQLite migrations: `migrations/001_init.sql`, `migrations/002_triage_claims.sql`
- PostgreSQL / Supabase RLS migration: `supabase/migrations/202611290001_supabase_init.sql`

## Containerized Verification

```bash
docker build -t clinix-hmis .
docker run --rm clinix-hmis
```
