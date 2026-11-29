# Architecture Overview

## Clinical Audit Persistence
All patient profile reads, admissions, ward transfers, critical lab sign-offs, and medication dispenses write structured records into `clinical_audit_log` with actor identity and role metadata.

## Bed Lifecycle State Machine
Beds transition strictly through `AVAILABLE -> OCCUPIED -> SANITIZING -> AVAILABLE`. Transfers immediately seal the active `bed_stay_segments` record and open a new segment at the target care tier's hourly rate.

