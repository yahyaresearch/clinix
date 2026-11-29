export type BiologicalSex = 'M' | 'F' | 'O';

export type CareTier = 'GENERAL' | 'HDU' | 'ICU' | 'NICU';

export type BedStatus = 'AVAILABLE' | 'OCCUPIED' | 'SANITIZING' | 'MAINTENANCE';

export type LabFlag = 'NORMAL' | 'LOW' | 'HIGH' | 'CRITICAL_LOW' | 'CRITICAL_HIGH';

export interface PatientRecord {
  id: string;
  mrn: string;
  fullName: string;
  dateOfBirth: string;
  biologicalSex: BiologicalSex;
  allergies: string[];
  insuranceDeductibleRemainingMinor: number;
  insuranceCopayBps: number;
  createdAt: string;
}

export interface BedRecord {
  id: string;
  wardCode: string;
  bedNumber: string;
  careTier: CareTier;
  hourlyRateMinor: number;
  status: BedStatus;
  currentAdmissionId: string | null;
}

export interface AdmissionRecord {
  id: string;
  patientId: string;
  bedId: string;
  admittedAt: string;
  dischargedAt: string | null;
  status: 'ACTIVE' | 'DISCHARGED';
  attendingClinicianId: string;
}

export interface BedStaySegment {
  id: string;
  admissionId: string;
  bedId: string;
  careTier: CareTier;
  hourlyRateMinor: number;
  startedAt: string;
  endedAt: string | null;
}

export interface LabReferenceRange {
  id: string;
  analyteCode: string;
  sex: 'ANY' | 'M' | 'F';
  minAgeDays: number;
  maxAgeDays: number;
  lowNormal: number;
  highNormal: number;
  criticalLow: number | null;
  criticalHigh: number | null;
  unit: string;
}

export interface LabObservationRecord {
  id: string;
  patientId: string;
  analyteCode: string;
  measuredValue: number;
  unit: string;
  flag: LabFlag;
  deltaAlert: boolean;
  observedAt: string;
  verifiedBy: string;
}

export interface PharmacyBatchRecord {
  id: string;
  drugCode: string;
  drugName: string;
  batchNumber: string;
  expiresOn: string;
  qtyOnHand: number;
  unitPriceMinor: number;
}

export interface DrugInteractionRule {
  drugA: string;
  drugB: string;
  severity: 'MODERATE' | 'CONTRAINDICATED';
  clinicalNote: string;
}

export interface DispenseOutcome {
  prescriptionId: string;
  drugCode: string;
  batchNumber: string;
  qtyDispensed: number;
  totalChargeMinor: number;
  insurerShareMinor: number;
  patientShareMinor: number;
  warnings: string[];
}

export interface ClinicalAuditRecord {
  seq: number;
  eventId: string;
  patientId: string | null;
  actorId: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string;
  detailsJson: string;
  recordedAt: string;
}

