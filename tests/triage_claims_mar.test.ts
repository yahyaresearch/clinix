import assert from 'node:assert/strict';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { RbacAuthorizationError, RbacGuard } from '../src/policies/rbac_guard.ts';
import { ExtendedClinicalRepository } from '../src/repositories/extended_repo.ts';
import { AppointmentConflictError, AppointmentSchedulerService } from '../src/services/appointment_scheduler.ts';
import { ClaimsScrubberService } from '../src/services/claims_scrubber.ts';
import { MarService, MarVerificationError } from '../src/services/mar_service.ts';
import { computeNews2Score, TriageNews2Service } from '../src/services/triage_news2.ts';
import { ClinixStorage } from '../src/storage.ts';

const MIGRATION_001 = join(import.meta.dirname, '..', 'migrations', '001_init.sql');
const MIGRATION_002 = join(import.meta.dirname, '..', 'migrations', '002_triage_claims.sql');

describe('clinix RBAC, NEWS2 triage, e-MAR, appointment scheduler & claims scrubber', () => {
  let storage: ClinixStorage;
  let repo: ExtendedClinicalRepository;
  let rbac: RbacGuard;
  let triage: TriageNews2Service;
  let mar: MarService;
  let scheduler: AppointmentSchedulerService;
  let claims: ClaimsScrubberService;

  beforeEach(() => {
    storage = new ClinixStorage(':memory:');
    storage.runMigration(MIGRATION_001);
    storage.runMigration(MIGRATION_002);

    repo = new ExtendedClinicalRepository(storage);
    rbac = new RbacGuard(storage);
    triage = new TriageNews2Service(repo);
    mar = new MarService(repo);
    scheduler = new AppointmentSchedulerService(repo);
    claims = new ClaimsScrubberService(repo);

    storage.insertPatient(
      {
        id: 'pat-m1',
        mrn: 'MRN-TEST-101',
        fullName: 'Karan Verma',
        dateOfBirth: '1982-05-10',
        biologicalSex: 'M',
        allergies: ['SULFA'],
        insuranceDeductibleRemainingMinor: 2000,
        insuranceCopayBps: 2000,
        createdAt: '2026-11-20T08:00:00Z',
      },
      'admin-1',
      'ADMIN',
    );

    storage.insertPatient(
      {
        id: 'pat-f2',
        mrn: 'MRN-TEST-102',
        fullName: 'Nadia Hassan',
        dateOfBirth: '1990-08-19',
        biologicalSex: 'F',
        allergies: [],
        insuranceDeductibleRemainingMinor: 0,
        insuranceCopayBps: 1000,
        createdAt: '2026-11-20T08:05:00Z',
      },
      'admin-1',
      'ADMIN',
    );
  });

  afterEach(() => {
    storage.close();
  });

  it('enforces RBAC policy matrix and records RBAC_DENY / PHI_POLICY_ALLOW audit events', () => {
    const ok = rbac.authorize({
      actorId: 'nurse-1',
      role: 'NURSE',
      permission: 'mar:administer',
      patientId: 'pat-m1',
      resourceType: 'MAR_ADMINISTRATION',
      resourceId: 'mar-1',
      auditPhi: true,
    });
    assert.equal(ok.role, 'NURSE');

    assert.throws(
      () =>
        rbac.authorize({
          actorId: 'desk-2',
          role: 'RECEPTION',
          permission: 'pharmacy:dispense',
          patientId: 'pat-m1',
          resourceType: 'PRESCRIPTION',
          resourceId: 'rx-1',
        }),
      RbacAuthorizationError,
    );

    assert.throws(
      () =>
        rbac.authorize({
          actorId: 'rogue',
          role: 'UNTRUSTED_GUEST',
          permission: 'patients:read',
          patientId: 'pat-m1',
          resourceType: 'PATIENT',
          resourceId: 'pat-m1',
        }),
      RbacAuthorizationError,
    );

    const trail = storage.getPatientAuditTrail('pat-m1');
    assert.ok(trail.some((e) => e.action === 'PHI_POLICY_ALLOW' && e.actorId === 'nurse-1'));
    assert.ok(trail.some((e) => e.action === 'RBAC_DENY' && e.actorId === 'desk-2'));
    assert.ok(trail.some((e) => e.action === 'RBAC_DENY' && e.actorId === 'rogue'));
  });

  it('computes NEWS2 scores and escalation tiers across LOW, LOW_MEDIUM, MEDIUM, and HIGH_EMERGENCY', () => {
    const low = computeNews2Score({
      respiratoryRate: 16,
      spo2Pct: 98,
      supplementalO2: false,
      systolicBp: 120,
      pulseBpm: 72,
      consciousnessAvpu: 'A',
      temperatureC: 36.8,
    });
    assert.equal(low.news2Score, 0);
    assert.equal(low.escalationTier, 'LOW');

    // Single parameter = 3 (pulse 135) while total = 3 -> LOW_MEDIUM
    const lowMed = computeNews2Score({
      respiratoryRate: 16,
      spo2Pct: 98,
      supplementalO2: false,
      systolicBp: 120,
      pulseBpm: 135,
      consciousnessAvpu: 'A',
      temperatureC: 36.8,
    });
    assert.equal(lowMed.news2Score, 3);
    assert.equal(lowMed.maxSingleParamScore, 3);
    assert.equal(lowMed.escalationTier, 'LOW_MEDIUM');

    // Total = 5 (RR 22 => 2, SpO2 93 => 2, Temp 38.4 => 1) -> MEDIUM
    const med = computeNews2Score({
      respiratoryRate: 22,
      spo2Pct: 93,
      supplementalO2: false,
      systolicBp: 118,
      pulseBpm: 88,
      consciousnessAvpu: 'A',
      temperatureC: 38.4,
    });
    assert.equal(med.news2Score, 5);
    assert.equal(med.escalationTier, 'MEDIUM');

    // Persisted HIGH_EMERGENCY triage
    const saved = triage.recordAndScoreVitals({
      patientId: 'pat-m1',
      respiratoryRate: 28,
      spo2Pct: 89,
      supplementalO2: true,
      systolicBp: 88,
      pulseBpm: 134,
      consciousnessAvpu: 'V',
      temperatureC: 39.4,
      recordedBy: 'nurse-aria',
      recordedAtIso: '2026-11-29T07:00:00Z',
    });
    assert.ok(saved.assessment.news2Score >= 7);
    assert.equal(saved.assessment.escalationTier, 'HIGH_EMERGENCY');
    assert.equal(repo.listTriageAssessments('pat-m1').length, 1);
  });

  it('tracks e-MAR barcode verification, late administration, and missed-dose detection', () => {
    const onTimeOrder = mar.scheduleDose({
      patientId: 'pat-m1',
      drugCode: 'CEFAZOLIN',
      doseLabel: '1 g IV',
      route: 'IV',
      expectedBatchNumber: 'CZ-100',
      scheduledAtIso: '2026-11-29T08:00:00Z',
      actorId: 'dr-1',
      actorRole: 'PHYSICIAN',
    });

    // Wrong medication barcode must fail
    assert.throws(
      () =>
        mar.administerDose({
          marId: onTimeOrder.id,
          nurseId: 'nurse-1',
          medicationBarcode: 'BATCH:WRONG-999',
          patientBarcode: 'MRN:MRN-TEST-101',
          administeredAtIso: '2026-11-29T08:05:00Z',
        }),
      MarVerificationError,
    );

    // Wrong patient wristband must fail
    assert.throws(
      () =>
        mar.administerDose({
          marId: onTimeOrder.id,
          nurseId: 'nurse-1',
          medicationBarcode: 'BATCH:CZ-100',
          patientBarcode: 'MRN:MRN-TEST-102',
          administeredAtIso: '2026-11-29T08:05:00Z',
        }),
      MarVerificationError,
    );

    // Valid scan within 30 min window -> ADMINISTERED
    const given = mar.administerDose({
      marId: onTimeOrder.id,
      nurseId: 'nurse-1',
      medicationBarcode: 'BATCH:CZ-100',
      patientBarcode: 'MRN:MRN-TEST-101',
      administeredAtIso: '2026-11-29T08:10:00Z',
    });
    assert.equal(given.status, 'ADMINISTERED');

    // Late dose (>30 min past scheduledAt) -> LATE
    const lateOrder = mar.scheduleDose({
      patientId: 'pat-m1',
      drugCode: 'METFORMIN',
      doseLabel: '500 mg PO',
      route: 'PO',
      scheduledAtIso: '2026-11-29T08:00:00Z',
      actorId: 'dr-1',
      actorRole: 'PHYSICIAN',
    });
    const lateGiven = mar.administerDose({
      marId: lateOrder.id,
      nurseId: 'nurse-1',
      medicationBarcode: 'RX:METFORMIN',
      administeredAtIso: '2026-11-29T08:45:00Z',
    });
    assert.equal(lateGiven.status, 'LATE');

    // Missed dose watchdog marks overdue (>60 min) SCHEDULED entry as MISSED
    const overdueOrder = mar.scheduleDose({
      patientId: 'pat-f2',
      drugCode: 'INSULIN_REG',
      doseLabel: '6 Units SC',
      route: 'SC',
      scheduledAtIso: '2026-11-29T06:00:00Z',
      actorId: 'dr-1',
      actorRole: 'PHYSICIAN',
    });
    const scan = mar.detectMissedAndDueDoses({
      asOfIso: '2026-11-29T07:30:00Z',
      graceMinutes: 60,
    });
    assert.equal(scan.markedMissed.length, 1);
    assert.equal(scan.markedMissed[0].id, overdueOrder.id);
    assert.equal(scan.markedMissed[0].status, 'MISSED');
  });

  it('enforces appointment buffer times, emergency preemption, and displaced-patient rebooking', () => {
    // 2026-11-30 is Monday (dayOfWeek = 1)
    scheduler.registerDoctorSchedule({
      clinicianId: 'dr-santos',
      clinicianName: 'Dr. Elena Santos',
      department: 'CARDIOLOGY',
      dayOfWeek: 1,
      startTime: '09:00',
      endTime: '12:00',
      slotMinutes: 20,
      bufferMinutes: 10,
    });

    const slots = scheduler.generateSlots('dr-santos', '2026-11-30');
    assert.equal(slots.length, 6);
    assert.equal(slots[0].startAt, '2026-11-30T09:00:00Z');
    assert.equal(slots[1].startAt, '2026-11-30T09:30:00Z');

    // Book 09:00-09:20 routine
    const routine = scheduler.bookAppointment({
      patientId: 'pat-m1',
      clinicianId: 'dr-santos',
      department: 'CARDIOLOGY',
      startAtIso: '2026-11-30T09:00:00Z',
      endAtIso: '2026-11-30T09:20:00Z',
      priority: 'ROUTINE',
      reason: 'Routine echo follow-up',
      actorId: 'desk-1',
      actorRole: 'RECEPTION',
    });

    // Attempting to book 09:25-09:45 violates 10-minute turnaround buffer after 09:20
    assert.throws(
      () =>
        scheduler.bookAppointment({
          patientId: 'pat-f2',
          clinicianId: 'dr-santos',
          department: 'CARDIOLOGY',
          startAtIso: '2026-11-30T09:25:00Z',
          endAtIso: '2026-11-30T09:45:00Z',
          priority: 'ROUTINE',
          reason: 'Hypertension check',
          actorId: 'desk-1',
          actorRole: 'RECEPTION',
        }),
      AppointmentConflictError,
    );

    // Emergency preemption displaces routine appointment into rebooking queue
    const emergencyResult = scheduler.bookAppointment({
      patientId: 'pat-f2',
      clinicianId: 'dr-santos',
      department: 'CARDIOLOGY',
      startAtIso: '2026-11-30T09:00:00Z',
      endAtIso: '2026-11-30T09:20:00Z',
      priority: 'EMERGENCY',
      reason: 'STEMI acute chest pain',
      actorId: 'dr-santos',
      actorRole: 'PHYSICIAN',
      allowEmergencyPreemption: true,
    });

    assert.equal(emergencyResult.displacedAppointments.length, 1);
    assert.equal(emergencyResult.displacedAppointments[0].id, routine.appointment.id);
    assert.equal(emergencyResult.rebookingItems.length, 1);

    const rebooked = scheduler.processRebookingQueue({
      clinicianId: 'dr-santos',
      targetDateYmd: '2026-11-30',
      actorId: 'desk-1',
      actorRole: 'RECEPTION',
    });
    assert.equal(rebooked.length, 1);
    assert.equal(rebooked[0].status, 'REBOOKED');
    assert.equal(rebooked[0].startAt, '2026-11-30T09:30:00Z');
  });

  it('scrubs insurance claims for ICD-10 syntax, sex mismatch, NCCI conflicts, and duplicates', () => {
    const clean = claims.scrubAndSaveClaim({
      patientId: 'pat-m1',
      payerCode: 'BCBS-PPO',
      serviceDate: '2026-11-29',
      primaryIcd10: 'I21.4',
      cptCodes: ['99291'],
      billedAmountMinor: 120000,
      submittedBy: 'bill-1',
    });
    assert.equal(clean.scrubStatus, 'CLEAN');
    assert.equal(clean.cleanClaimScore, 100);

    // Duplicate claim submission must be flagged & rejected
    const duplicate = claims.scrubAndSaveClaim({
      patientId: 'pat-m1',
      payerCode: 'BCBS-PPO',
      serviceDate: '2026-11-29',
      primaryIcd10: 'I21.4',
      cptCodes: ['99291'],
      billedAmountMinor: 120000,
      submittedBy: 'bill-1',
    });
    assert.equal(duplicate.scrubStatus, 'REJECTED');
    assert.ok(duplicate.scrubIssues.some((i) => i.code === 'DUPLICATE_CLAIM_DETECTED'));

    // Sex-diagnosis mismatch (obstetric code O80 on biological male) + conflicting outpatient E/Ms
    const invalid = claims.scrubAndSaveClaim({
      patientId: 'pat-m1',
      payerCode: 'AETNA',
      serviceDate: '2026-11-29',
      primaryIcd10: 'O80',
      cptCodes: ['99213', '99214'],
      billedAmountMinor: 45000,
      submittedBy: 'bill-1',
    });
    assert.equal(invalid.scrubStatus, 'REJECTED');
    assert.ok(invalid.scrubIssues.some((i) => i.code === 'SEX_DIAGNOSIS_MISMATCH'));
    assert.ok(invalid.scrubIssues.some((i) => i.code === 'NCCI_CONFLICTING_OUTPATIENT_EM'));
  });
});
