import type { BedManagerService } from '../bed_manager.ts';
import type { LabEngineService } from '../lab_engine.ts';
import type { PharmacyDispenseService } from '../pharmacy.ts';
import type { ExtendedClinicalRepository } from '../repositories/extended_repo.ts';
import type { AppointmentSchedulerService } from '../services/appointment_scheduler.ts';
import type { ClaimsScrubberService } from '../services/claims_scrubber.ts';
import type { MarService } from '../services/mar_service.ts';
import type { TriageNews2Service } from '../services/triage_news2.ts';
import type { ClinixStorage } from '../storage.ts';
import type { DrugInteractionRule } from '../types.ts';

export const DEFAULT_DRUG_INTERACTIONS: DrugInteractionRule[] = [
  { drugA: 'WARFARIN', drugB: 'ASPIRIN_HIGH', severity: 'CONTRAINDICATED', clinicalNote: 'Severe gastrointestinal hemorrhage risk' },
  { drugA: 'METFORMIN', drugB: 'LISINOPRIL', severity: 'MODERATE', clinicalNote: 'Monitor renal function and serum potassium periodically' },
  { drugA: 'CEFAZOLIN', drugB: 'WARFARIN', severity: 'MODERATE', clinicalNote: 'Cephalosporins may potentiate anticoagulant INR response' },
  { drugA: 'INSULIN_REG', drugB: 'LISINOPRIL', severity: 'MODERATE', clinicalNote: 'ACE inhibitors may enhance hypoglycemic insulin sensitivity' },
];

export interface SeedContext {
  storage: ClinixStorage;
  repo: ExtendedClinicalRepository;
  beds: BedManagerService;
  labs: LabEngineService;
  pharmacy: PharmacyDispenseService;
  triage: TriageNews2Service;
  mar: MarService;
  scheduler: AppointmentSchedulerService;
  claims: ClaimsScrubberService;
}

/**
 * Populates an isolated synthetic hospital dataset (100% fictional patients,
 * beds, reference ranges, FEFO batches, schedules, vitals, and claims).
 */
export function seedDemoHospital(ctx: SeedContext): void {
  if (ctx.storage.listBeds().length > 0) return;

  const patients = [
    { id: 'pat-demo-1', mrn: 'MRN-SYN-1001', fullName: 'Aarav Menon', dateOfBirth: '1978-03-14', biologicalSex: 'M' as const, allergies: ['PENICILLIN'], insuranceDeductibleRemainingMinor: 5000, insuranceCopayBps: 2000, createdAt: '2026-11-20T08:00:00Z' },
    { id: 'pat-demo-2', mrn: 'MRN-SYN-1002', fullName: 'Elena Rostova', dateOfBirth: '1991-09-22', biologicalSex: 'F' as const, allergies: ['SULFA'], insuranceDeductibleRemainingMinor: 0, insuranceCopayBps: 1500, createdAt: '2026-11-20T08:15:00Z' },
    { id: 'pat-demo-3', mrn: 'MRN-SYN-1003', fullName: 'Liam OConnor', dateOfBirth: '2023-06-05', biologicalSex: 'M' as const, allergies: ['AMOXICILLIN'], insuranceDeductibleRemainingMinor: 1500, insuranceCopayBps: 1000, createdAt: '2026-11-20T08:30:00Z' },
    { id: 'pat-demo-4', mrn: 'MRN-SYN-1004', fullName: 'Maya Lin-Park', dateOfBirth: '1962-11-08', biologicalSex: 'F' as const, allergies: [], insuranceDeductibleRemainingMinor: 8000, insuranceCopayBps: 2000, createdAt: '2026-11-20T08:45:00Z' },
  ];
  for (const p of patients) ctx.storage.insertPatient(p, 'seed-bot', 'ADMIN');

  const bedsData = [
    { id: 'bed-gen-101', wardCode: 'WARD-A', bedNumber: 'A-101', careTier: 'GENERAL' as const, hourlyRateMinor: 4500 },
    { id: 'bed-gen-102', wardCode: 'WARD-A', bedNumber: 'A-102', careTier: 'GENERAL' as const, hourlyRateMinor: 4500 },
    { id: 'bed-gen-103', wardCode: 'WARD-A', bedNumber: 'A-103', careTier: 'GENERAL' as const, hourlyRateMinor: 4500 },
    { id: 'bed-hdu-201', wardCode: 'HDU-1', bedNumber: 'H-201', careTier: 'HDU' as const, hourlyRateMinor: 12000 },
    { id: 'bed-hdu-202', wardCode: 'HDU-1', bedNumber: 'H-202', careTier: 'HDU' as const, hourlyRateMinor: 12000 },
    { id: 'bed-icu-301', wardCode: 'ICU-1', bedNumber: 'ICU-01', careTier: 'ICU' as const, hourlyRateMinor: 28000 },
    { id: 'bed-icu-302', wardCode: 'ICU-1', bedNumber: 'ICU-02', careTier: 'ICU' as const, hourlyRateMinor: 28000 },
    { id: 'bed-nicu-401', wardCode: 'NICU-1', bedNumber: 'N-401', careTier: 'NICU' as const, hourlyRateMinor: 31000 },
  ];
  for (const b of bedsData) ctx.storage.insertBed({ ...b, status: 'AVAILABLE', currentAdmissionId: null });

  const refRanges = [
    { id: 'rr-hgb-ped', analyteCode: 'HGB', sex: 'ANY' as const, minAgeDays: 0, maxAgeDays: 2190, lowNormal: 11.0, highNormal: 14.0, criticalLow: 7.0, criticalHigh: 20.0, unit: 'g/dL' },
    { id: 'rr-hgb-m', analyteCode: 'HGB', sex: 'M' as const, minAgeDays: 2191, maxAgeDays: 40000, lowNormal: 13.5, highNormal: 17.5, criticalLow: 7.0, criticalHigh: 20.0, unit: 'g/dL' },
    { id: 'rr-hgb-f', analyteCode: 'HGB', sex: 'F' as const, minAgeDays: 2191, maxAgeDays: 40000, lowNormal: 12.0, highNormal: 15.5, criticalLow: 6.5, criticalHigh: 19.0, unit: 'g/dL' },
    { id: 'rr-k-any', analyteCode: 'POTASSIUM', sex: 'ANY' as const, minAgeDays: 0, maxAgeDays: 40000, lowNormal: 3.5, highNormal: 5.1, criticalLow: 2.5, criticalHigh: 6.2, unit: 'mmol/L' },
    { id: 'rr-glu-any', analyteCode: 'GLUCOSE', sex: 'ANY' as const, minAgeDays: 0, maxAgeDays: 40000, lowNormal: 70, highNormal: 140, criticalLow: 45, criticalHigh: 400, unit: 'mg/dL' },
    { id: 'rr-trop-any', analyteCode: 'TROPONIN_I', sex: 'ANY' as const, minAgeDays: 0, maxAgeDays: 40000, lowNormal: 0.0, highNormal: 0.04, criticalLow: null, criticalHigh: 0.4, unit: 'ng/mL' },
  ];
  for (const rr of refRanges) ctx.storage.insertReferenceRange(rr);

  const batches = [
    { id: 'batch-warf-1', drugCode: 'WARFARIN', drugName: 'Warfarin Sodium 5mg', batchNumber: 'WF-2027A', expiresOn: '2027-08-31', qtyOnHand: 120, unitPriceMinor: 450 },
    { id: 'batch-asp-1', drugCode: 'ASPIRIN_HIGH', drugName: 'Aspirin 325mg EC', batchNumber: 'AS-2027B', expiresOn: '2027-10-15', qtyOnHand: 90, unitPriceMinor: 250 },
    { id: 'batch-met-1', drugCode: 'METFORMIN', drugName: 'Metformin HCl 500mg', batchNumber: 'MT-2027C', expiresOn: '2028-01-20', qtyOnHand: 200, unitPriceMinor: 300 },
    { id: 'batch-lis-1', drugCode: 'LISINOPRIL', drugName: 'Lisinopril 10mg', batchNumber: 'LS-2027D', expiresOn: '2027-12-01', qtyOnHand: 150, unitPriceMinor: 380 },
    { id: 'batch-amox-1', drugCode: 'AMOXICILLIN', drugName: 'Amoxicillin 500mg', batchNumber: 'AM-2027E', expiresOn: '2027-09-30', qtyOnHand: 85, unitPriceMinor: 410 },
    { id: 'batch-ins-1', drugCode: 'INSULIN_REG', drugName: 'Regular Insulin 100U/mL', batchNumber: 'IN-2027F', expiresOn: '2027-06-15', qtyOnHand: 40, unitPriceMinor: 1850 },
    { id: 'batch-cef-1', drugCode: 'CEFAZOLIN', drugName: 'Cefazolin 1g IV Vial', batchNumber: 'CZ-2027G', expiresOn: '2027-11-11', qtyOnHand: 60, unitPriceMinor: 920 },
  ];
  for (const batch of batches) ctx.storage.insertPharmacyBatch(batch);

  const adm1 = ctx.beds.admitPatient({ patientId: 'pat-demo-1', bedId: 'bed-icu-301', admittedAtIso: '2026-11-28T06:00:00Z', attendingClinicianId: 'dr-santos', actorRole: 'PHYSICIAN' });
  const adm2 = ctx.beds.admitPatient({ patientId: 'pat-demo-2', bedId: 'bed-gen-101', admittedAtIso: '2026-11-28T11:30:00Z', attendingClinicianId: 'dr-kapoor', actorRole: 'PHYSICIAN' });
  const tempAdm = ctx.beds.admitPatient({ patientId: 'pat-demo-4', bedId: 'bed-gen-103', admittedAtIso: '2026-11-27T09:00:00Z', attendingClinicianId: 'dr-kapoor', actorRole: 'PHYSICIAN' });
  ctx.beds.dischargeAndComputeBill({ admissionId: tempAdm.id, dischargedAtIso: '2026-11-28T09:00:00Z', actorId: 'dr-kapoor', actorRole: 'PHYSICIAN' });

  ctx.triage.recordAndScoreVitals({
    patientId: 'pat-demo-1', admissionId: adm1.id, respiratoryRate: 26, spo2Pct: 90,
    supplementalO2: true, systolicBp: 92, pulseBpm: 124, consciousnessAvpu: 'V',
    temperatureC: 38.7, recordedBy: 'nurse-aria', recordedAtIso: '2026-11-29T06:15:00Z',
  }, 'NURSE');

  ctx.triage.recordAndScoreVitals({
    patientId: 'pat-demo-2', admissionId: adm2.id, respiratoryRate: 16, spo2Pct: 98,
    supplementalO2: false, systolicBp: 118, pulseBpm: 74, consciousnessAvpu: 'A',
    temperatureC: 36.8, recordedBy: 'nurse-aria', recordedAtIso: '2026-11-29T06:30:00Z',
  }, 'NURSE');

  ctx.labs.recordObservation({ patientId: 'pat-demo-1', analyteCode: 'TROPONIN_I', measuredValue: 0.85, unit: 'ng/mL', observedAtIso: '2026-11-29T06:20:00Z', verifiedBy: 'path-chen' });
  ctx.labs.recordObservation({ patientId: 'pat-demo-2', analyteCode: 'HGB', measuredValue: 13.1, unit: 'g/dL', observedAtIso: '2026-11-29T06:25:00Z', verifiedBy: 'path-chen' });
  ctx.labs.recordObservation({ patientId: 'pat-demo-3', analyteCode: 'POTASSIUM', measuredValue: 2.4, unit: 'mmol/L', observedAtIso: '2026-11-29T06:40:00Z', verifiedBy: 'path-chen' });

  const rx1 = ctx.pharmacy.dispenseMedication({ patientId: 'pat-demo-4', drugCode: 'METFORMIN', qty: 10, prescribedBy: 'dr-kapoor', pharmacistId: 'pharm-nair', dispensedAtIso: '2026-11-29T05:00:00Z' });
  ctx.mar.scheduleDose({ prescriptionId: rx1.prescriptionId, patientId: 'pat-demo-4', drugCode: 'METFORMIN', doseLabel: '500 mg PO', route: 'PO', expectedBatchNumber: rx1.batchNumber, scheduledAtIso: '2026-11-29T08:00:00Z', actorId: 'dr-kapoor', actorRole: 'PHYSICIAN' });
  ctx.mar.scheduleDose({ patientId: 'pat-demo-1', drugCode: 'CEFAZOLIN', doseLabel: '1 g IVPB', route: 'IV', expectedBatchNumber: 'CZ-2027G', scheduledAtIso: '2026-11-29T07:30:00Z', actorId: 'dr-santos', actorRole: 'PHYSICIAN' });

  for (let dow = 0; dow <= 6; dow++) {
    ctx.scheduler.registerDoctorSchedule({ clinicianId: 'dr-santos', clinicianName: 'Dr. Elena Santos (Cardiology)', department: 'CARDIOLOGY', dayOfWeek: dow, startTime: '09:00', endTime: '17:00', slotMinutes: 20, bufferMinutes: 10 });
    ctx.scheduler.registerDoctorSchedule({ clinicianId: 'dr-kapoor', clinicianName: 'Dr. Dev Kapoor (Internal Med)', department: 'INTERNAL_MEDICINE', dayOfWeek: dow, startTime: '08:00', endTime: '16:00', slotMinutes: 25, bufferMinutes: 5 });
  }

  ctx.scheduler.bookAppointment({ patientId: 'pat-demo-4', clinicianId: 'dr-santos', department: 'CARDIOLOGY', startAtIso: '2026-11-30T09:00:00Z', endAtIso: '2026-11-30T09:20:00Z', priority: 'ROUTINE', reason: 'Post-discharge echocardiogram review', actorId: 'desk-1', actorRole: 'RECEPTION', createdAtIso: '2026-11-29T06:45:00Z' });
  ctx.claims.scrubAndSaveClaim({ patientId: 'pat-demo-1', admissionId: adm1.id, payerCode: 'AETNA-COMM', serviceDate: '2026-11-29', primaryIcd10: 'I21.4', secondaryIcd10: ['I10'], cptCodes: ['99291'], billedAmountMinor: 185000, submittedBy: 'bill-morgan', actorRole: 'BILLING', scrubbedAtIso: '2026-11-29T06:50:00Z' });
}
