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

export type ClinicalRole =
  | 'ADMIN'
  | 'PHYSICIAN'
  | 'NURSE'
  | 'PHARMACIST'
  | 'PATHOLOGIST'
  | 'BILLING'
  | 'RECEPTION';

export type ClinicalPermission =
  | 'patients:read'
  | 'patients:write'
  | 'beds:read'
  | 'beds:admit'
  | 'beds:transfer'
  | 'beds:discharge'
  | 'beds:sanitize'
  | 'vitals:read'
  | 'vitals:record'
  | 'labs:read'
  | 'labs:record'
  | 'pharmacy:read'
  | 'pharmacy:dispense'
  | 'mar:read'
  | 'mar:schedule'
  | 'mar:administer'
  | 'appointments:read'
  | 'appointments:book'
  | 'appointments:emergency_override'
  | 'claims:read'
  | 'claims:scrub'
  | 'audit:read';

export interface ActorContext {
  actorId: string;
  role: ClinicalRole;
}

export type AvpuState = 'A' | 'C' | 'V' | 'P' | 'U';

export type News2EscalationTier = 'LOW' | 'LOW_MEDIUM' | 'MEDIUM' | 'HIGH_EMERGENCY';

export interface VitalSignsInput {
  patientId: string;
  admissionId?: string | null;
  respiratoryRate: number;
  spo2Pct: number;
  supplementalO2: boolean;
  hypercapnicScale2?: boolean;
  systolicBp: number;
  pulseBpm: number;
  consciousnessAvpu: AvpuState;
  temperatureC: number;
  recordedBy: string;
  recordedAtIso: string;
}

export interface VitalSignsRecord {
  id: string;
  patientId: string;
  admissionId: string | null;
  respiratoryRate: number;
  spo2Pct: number;
  supplementalO2: boolean;
  hypercapnicScale2: boolean;
  systolicBp: number;
  pulseBpm: number;
  consciousnessAvpu: AvpuState;
  temperatureC: number;
  recordedBy: string;
  recordedAt: string;
}

export interface News2ParameterBreakdown {
  respiratoryRate: number;
  spo2: number;
  supplementalO2: number;
  systolicBp: number;
  pulse: number;
  consciousness: number;
  temperature: number;
}

export interface TriageAssessmentRecord {
  id: string;
  patientId: string;
  vitalSignsId: string;
  news2Score: number;
  maxSingleParamScore: number;
  escalationTier: News2EscalationTier;
  clinicalResponseNote: string;
  assessedBy: string;
  assessedAt: string;
  breakdown?: News2ParameterBreakdown;
}

export type MarRoute = 'PO' | 'IV' | 'IM' | 'SC' | 'TOPICAL' | 'INH';
export type MarStatus = 'SCHEDULED' | 'ADMINISTERED' | 'LATE' | 'MISSED' | 'HELD' | 'REFUSED';

export interface MarAdministrationRecord {
  id: string;
  prescriptionId: string | null;
  patientId: string;
  drugCode: string;
  doseLabel: string;
  route: MarRoute;
  expectedBatchNumber: string | null;
  scheduledAt: string;
  administeredAt: string | null;
  status: MarStatus;
  barcodeScanned: string | null;
  nurseId: string | null;
  notes: string;
}

export interface DoctorScheduleRecord {
  id: string;
  clinicianId: string;
  clinicianName: string;
  department: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  slotMinutes: number;
  bufferMinutes: number;
  active: boolean;
}

export type AppointmentPriority = 'ROUTINE' | 'URGENT' | 'EMERGENCY';
export type AppointmentStatus = 'BOOKED' | 'COMPLETED' | 'CANCELLED' | 'DISPLACED' | 'REBOOKED';

export interface AppointmentRecord {
  id: string;
  patientId: string;
  clinicianId: string;
  department: string;
  startAt: string;
  endAt: string;
  priority: AppointmentPriority;
  status: AppointmentStatus;
  displacedByAppointmentId: string | null;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export interface RebookingQueueItem {
  id: string;
  displacedAppointmentId: string;
  patientId: string;
  originalClinicianId: string;
  priorityRank: number;
  status: 'PENDING' | 'REBOOKED' | 'RESOLVED';
  rebookedAppointmentId: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export type ClaimScrubStatus = 'DRAFT' | 'CLEAN' | 'NEEDS_REVIEW' | 'REJECTED' | 'SUBMITTED';

export interface ClaimScrubIssue {
  code: string;
  severity: 'ERROR' | 'WARNING' | 'INFO';
  field: string;
  message: string;
  deductionPoints: number;
}

export interface InsuranceClaimRecord {
  id: string;
  patientId: string;
  admissionId: string | null;
  payerCode: string;
  serviceDate: string;
  primaryIcd10: string;
  secondaryIcd10: string[];
  cptCodes: string[];
  billedAmountMinor: number;
  allowedAmountMinor: number;
  cleanClaimScore: number;
  scrubStatus: ClaimScrubStatus;
  scrubIssues: ClaimScrubIssue[];
  duplicateFingerprint: string;
  submittedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PrescriptionRecord {
  id: string;
  patientId: string;
  drugCode: string;
  batchId: string;
  qtyDispensed: number;
  totalChargeMinor: number;
  insurerShareMinor: number;
  patientShareMinor: number;
  prescribedBy: string;
  dispensedAt: string;
}


