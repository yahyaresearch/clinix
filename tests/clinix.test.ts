import assert from 'node:assert/strict';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { BedLifecycleError, BedManagerService } from '../src/bed_manager.ts';
import { LabEngineService } from '../src/lab_engine.ts';
import { ContraindicationError, PharmacyDispenseService } from '../src/pharmacy.ts';
import { ClinixStorage } from '../src/storage.ts';

const MIGRATION_PATH = join(import.meta.dirname, '..', 'migrations', '001_init.sql');

describe('clinix HMIS bed state machine, lab flagging & pharmacy dispensing', () => {
  let storage: ClinixStorage;
  let beds: BedManagerService;
  let labs: LabEngineService;
  let pharmacy: PharmacyDispenseService;

  beforeEach(() => {
    storage = new ClinixStorage(':memory:');
    storage.runMigration(MIGRATION_PATH);
    beds = new BedManagerService(storage);
    labs = new LabEngineService(storage);
    pharmacy = new PharmacyDispenseService(storage, [
      {
        drugA: 'WARFARIN',
        drugB: 'ASPIRIN_HIGH',
        severity: 'CONTRAINDICATED',
        clinicalNote: 'Severe gastrointestinal hemorrhage risk',
      },
      {
        drugA: 'METFORMIN',
        drugB: 'LISINOPRIL',
        severity: 'MODERATE',
        clinicalNote: 'Monitor renal function periodically',
      },
    ]);
  });

  afterEach(() => {
    storage.close();
  });

  it('tracks admission, ward->ICU transfer, sanitization lock, and hourly segment billing', () => {
    storage.insertPatient(
      {
        id: 'pat-1',
        mrn: 'MRN-8801',
        fullName: 'Aarav Sharma',
        dateOfBirth: '1980-04-12',
        biologicalSex: 'M',
        allergies: ['PENICILLIN'],
        insuranceDeductibleRemainingMinor: 5000,
        insuranceCopayBps: 2000,
        createdAt: '2026-10-01T08:00:00Z',
      },
      'desk-1',
      'RECEPTION',
    );

    storage.insertBed({
      id: 'bed-gen-1',
      wardCode: 'WARD-A',
      bedNumber: 'A-101',
      careTier: 'GENERAL',
      hourlyRateMinor: 5000,
      status: 'AVAILABLE',
      currentAdmissionId: null,
    });

    storage.insertBed({
      id: 'bed-icu-1',
      wardCode: 'ICU-1',
      bedNumber: 'ICU-02',
      careTier: 'ICU',
      hourlyRateMinor: 25000,
      status: 'AVAILABLE',
      currentAdmissionId: null,
    });

    const admission = beds.admitPatient({
      patientId: 'pat-1',
      bedId: 'bed-gen-1',
      admittedAtIso: '2026-10-10T10:00:00Z',
      attendingClinicianId: 'dr-mehta',
      actorRole: 'PHYSICIAN',
    });

    // Transfer after 2.5 hours -> billed as 3 hours on General Ward (3 * 5000 = 15000)
    beds.transferBed({
      admissionId: admission.id,
      targetBedId: 'bed-icu-1',
      transferredAtIso: '2026-10-10T12:30:00Z',
      actorId: 'dr-mehta',
      actorRole: 'PHYSICIAN',
    });

    // Vacated bed must remain blocked in SANITIZING until housekeeping clears it
    assert.equal(storage.getBed('bed-gen-1')?.status, 'SANITIZING');
    assert.throws(
      () =>
        beds.admitPatient({
          patientId: 'pat-1',
          bedId: 'bed-gen-1',
          admittedAtIso: '2026-10-10T13:00:00Z',
          attendingClinicianId: 'dr-mehta',
          actorRole: 'PHYSICIAN',
        }),
      BedLifecycleError,
    );

    beds.markBedSanitized('bed-gen-1', 'hk-staff-4');
    assert.equal(storage.getBed('bed-gen-1')?.status, 'AVAILABLE');

    // Discharge after 4 hours in ICU -> 4 * 25000 = 100000; total = 115000
    const bill = beds.dischargeAndComputeBill({
      admissionId: admission.id,
      dischargedAtIso: '2026-10-10T16:30:00Z',
      actorId: 'dr-mehta',
      actorRole: 'PHYSICIAN',
    });

    assert.equal(bill.totalHoursBilled, 7);
    assert.equal(bill.totalAmountMinor, 115000);

    // Explicit PHI read leaves an audit record
    storage.getPatient('pat-1', 'auditor-9', 'COMPLIANCE');
    const trail = storage.getPatientAuditTrail('pat-1');
    assert.ok(trail.some((e) => e.action === 'PHI_READ' && e.actorId === 'auditor-9'));
  });

  it('flags pediatric vs adult hemoglobin intervals and fires critical + delta alerts', () => {
    storage.insertPatient(
      {
        id: 'pat-child',
        mrn: 'MRN-PED-1',
        fullName: 'Riya Patel',
        dateOfBirth: '2024-10-01', // ~2 years old in 2026
        biologicalSex: 'F',
        allergies: [],
        insuranceDeductibleRemainingMinor: 0,
        insuranceCopayBps: 1000,
        createdAt: '2026-10-01T00:00:00Z',
      },
      'desk-1',
      'RECEPTION',
    );

    // Pediatric range (0 - 5 years)
    storage.insertReferenceRange({
      id: 'rr-hgb-ped',
      analyteCode: 'HGB',
      sex: 'ANY',
      minAgeDays: 0,
      maxAgeDays: 1825,
      lowNormal: 11.0,
      highNormal: 14.0,
      criticalLow: 7.0,
      criticalHigh: 20.0,
      unit: 'g/dL',
    });

    // Adult female range
    storage.insertReferenceRange({
      id: 'rr-hgb-adult-f',
      analyteCode: 'HGB',
      sex: 'F',
      minAgeDays: 6570,
      maxAgeDays: 36500,
      lowNormal: 12.0,
      highNormal: 15.5,
      criticalLow: 6.5,
      criticalHigh: 19.0,
      unit: 'g/dL',
    });

    const first = labs.recordObservation({
      patientId: 'pat-child',
      analyteCode: 'HGB',
      measuredValue: 11.5,
      unit: 'g/dL',
      observedAtIso: '2026-10-05T09:00:00Z',
      verifiedBy: 'path-1',
    });
    assert.equal(first.flag, 'NORMAL');
    assert.equal(first.deltaAlert, false);

    // Sudden drop from 11.5 -> 6.5 (>43% delta & below pediatric criticalLow 7.0)
    const second = labs.recordObservation({
      patientId: 'pat-child',
      analyteCode: 'HGB',
      measuredValue: 6.5,
      unit: 'g/dL',
      observedAtIso: '2026-10-06T09:00:00Z',
      verifiedBy: 'path-1',
    });
    assert.equal(second.flag, 'CRITICAL_LOW');
    assert.equal(second.deltaAlert, true);
  });

  it('blocks allergy/contraindicated prescriptions and splits deductible + copay', () => {
    storage.insertPatient(
      {
        id: 'pat-rx',
        mrn: 'MRN-RX-42',
        fullName: 'Vikram Rao',
        dateOfBirth: '1975-06-15',
        biologicalSex: 'M',
        allergies: ['AMOXICILLIN'],
        insuranceDeductibleRemainingMinor: 2000,
        insuranceCopayBps: 2000, // 20%
        createdAt: '2026-10-01T00:00:00Z',
      },
      'desk-1',
      'RECEPTION',
    );

    storage.insertPharmacyBatch({
      id: 'batch-warfarin',
      drugCode: 'WARFARIN',
      drugName: 'Warfarin 5mg',
      batchNumber: 'W-2026-A',
      expiresOn: '2027-06-30',
      qtyOnHand: 30,
      unitPriceMinor: 500,
    });
    storage.insertPharmacyBatch({
      id: 'batch-aspirin',
      drugCode: 'ASPIRIN_HIGH',
      drugName: 'Aspirin 325mg',
      batchNumber: 'A-2026-B',
      expiresOn: '2027-08-31',
      qtyOnHand: 20,
      unitPriceMinor: 300,
    });
    storage.insertPharmacyBatch({
      id: 'batch-amox',
      drugCode: 'AMOXICILLIN',
      drugName: 'Amoxicillin 500mg',
      batchNumber: 'AM-2026',
      expiresOn: '2027-05-01',
      qtyOnHand: 50,
      unitPriceMinor: 400,
    });

    // Documented allergy must throw ContraindicationError
    assert.throws(
      () =>
        pharmacy.dispenseMedication({
          patientId: 'pat-rx',
          drugCode: 'AMOXICILLIN',
          qty: 5,
          prescribedBy: 'dr-1',
          pharmacistId: 'pharm-1',
          dispensedAtIso: '2026-10-15T11:00:00Z',
        }),
      ContraindicationError,
    );

    // Dispense 10 units of Warfarin = 5000 minor total
    // Deductible 2000 applied first -> 3000 post-deductible -> 20% copay = 600 -> patient=2600, insurer=2400
    const outcome = pharmacy.dispenseMedication({
      patientId: 'pat-rx',
      drugCode: 'WARFARIN',
      qty: 10,
      prescribedBy: 'dr-1',
      pharmacistId: 'pharm-1',
      dispensedAtIso: '2026-10-15T11:05:00Z',
    });

    assert.equal(outcome.totalChargeMinor, 5000);
    assert.equal(outcome.patientShareMinor, 2600);
    assert.equal(outcome.insurerShareMinor, 2400);

    // Subsequent high-dose aspirin must be blocked due to active Warfarin prescription
    assert.throws(
      () =>
        pharmacy.dispenseMedication({
          patientId: 'pat-rx',
          drugCode: 'ASPIRIN_HIGH',
          qty: 2,
          prescribedBy: 'dr-1',
          pharmacistId: 'pharm-1',
          dispensedAtIso: '2026-10-15T11:10:00Z',
        }),
      ContraindicationError,
    );
  });
});

