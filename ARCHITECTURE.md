# Architecture Overview

## RBAC Policy-Guarded Layered Monolith + PHI Audit Interceptor
Every HTTP request and clinical workflow passes through `RbacGuard` (`src/policies/rbac_guard.ts`), validating actor role permissions before hitting domain services (`BedManagerService`, `LabEngineService`, `PharmacyDispenseService`, `TriageNews2Service`, `MarService`, `AppointmentSchedulerService`, `ClaimsScrubberService`). Unauthorized attempts emit `RBAC_DENY` records into `clinical_audit_log` and return `403 RBAC_FORBIDDEN`.

## Persistence & Multi-Target Migrations
- **Local Runtime (`node:sqlite`)**: `migrations/001_init.sql` and `migrations/002_triage_claims.sql` backed by `ClinixStorage` and `ExtendedClinicalRepository`.
- **Production PostgreSQL / Supabase**: `supabase/migrations/202611290001_supabase_init.sql` defines `UUID`, `BIGINT`, `TIMESTAMPTZ`, `JSONB` columns, clinical constraints, indexes, and HIPAA Row-Level Security (RLS) policies keyed by JWT `clinix_role`.

## Bed Lifecycle State Machine
Beds transition strictly through `AVAILABLE -> OCCUPIED -> SANITIZING -> AVAILABLE`. Transfers immediately seal the active `bed_stay_segments` record and open a new segment at the target care tier's hourly rate.
