import type { DatabaseSync } from 'node:sqlite';
import type { ClinixStorage } from '../storage.ts';
import type {
  AppointmentPriority,
  AppointmentRecord,
  AppointmentStatus,
  AvpuState,
  ClaimScrubIssue,
  ClaimScrubStatus,
  DoctorScheduleRecord,
  InsuranceClaimRecord,
  MarAdministrationRecord,
  MarRoute,
  MarStatus,
  News2EscalationTier,
  RebookingQueueItem,
  TriageAssessmentRecord,
  VitalSignsRecord,
} from '../types.ts';

/**
 * Extended SQLite repository covering vital signs, NEWS2 triage assessments,
 * e-MAR medication administration records, doctor schedules, appointments,
 * emergency displacement rebooking queue, and insurance claims.
 */
export class ExtendedClinicalRepository {
  private readonly storage: ClinixStorage;
  private readonly db: DatabaseSync;

  constructor(storage: ClinixStorage) {
    this.storage = storage;
    this.db = storage.getDatabase();
  }

  public getStorage(): ClinixStorage {
    return this.storage;
  }

  public insertVitalSigns(v: VitalSignsRecord): void {
    this.db
      .prepare(
        `INSERT INTO vital_signs (id, patient_id, admission_id, respiratory_rate, spo2_pct, supplemental_o2,
         hypercapnic_scale2, systolic_bp, pulse_bpm, consciousness_avpu, temperature_c, recorded_by, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        v.id, v.patientId, v.admissionId, v.respiratoryRate, v.spo2Pct,
        v.supplementalO2 ? 1 : 0, v.hypercapnicScale2 ? 1 : 0, v.systolicBp,
        v.pulseBpm, v.consciousnessAvpu, v.temperatureC, v.recordedBy, v.recordedAt,
      );
  }

  public listPatientVitals(patientId: string, limit = 25): VitalSignsRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM vital_signs WHERE patient_id = ? ORDER BY recorded_at DESC LIMIT ?')
      .all(patientId, limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), patientId: String(r.patient_id),
      admissionId: r.admission_id ? String(r.admission_id) : null,
      respiratoryRate: Number(r.respiratory_rate), spo2Pct: Number(r.spo2_pct),
      supplementalO2: Number(r.supplemental_o2) === 1, hypercapnicScale2: Number(r.hypercapnic_scale2) === 1,
      systolicBp: Number(r.systolic_bp), pulseBpm: Number(r.pulse_bpm),
      consciousnessAvpu: r.consciousness_avpu as AvpuState, temperatureC: Number(r.temperature_c),
      recordedBy: String(r.recorded_by), recordedAt: String(r.recorded_at),
    }));
  }

  public insertTriageAssessment(t: TriageAssessmentRecord): void {
    this.db
      .prepare(
        `INSERT INTO triage_assessments (id, patient_id, vital_signs_id, news2_score, max_single_param_score,
         escalation_tier, clinical_response_note, assessed_by, assessed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        t.id, t.patientId, t.vitalSignsId, t.news2Score, t.maxSingleParamScore,
        t.escalationTier, t.clinicalResponseNote, t.assessedBy, t.assessedAt,
      );
  }

  public listTriageAssessments(patientId?: string, limit = 50): TriageAssessmentRecord[] {
    const rows = (patientId
      ? this.db.prepare('SELECT * FROM triage_assessments WHERE patient_id = ? ORDER BY assessed_at DESC LIMIT ?').all(patientId, limit)
      : this.db.prepare('SELECT * FROM triage_assessments ORDER BY assessed_at DESC LIMIT ?').all(limit)
    ) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), patientId: String(r.patient_id), vitalSignsId: String(r.vital_signs_id),
      news2Score: Number(r.news2_score), maxSingleParamScore: Number(r.max_single_param_score),
      escalationTier: r.escalation_tier as News2EscalationTier,
      clinicalResponseNote: String(r.clinical_response_note),
      assessedBy: String(r.assessed_by), assessedAt: String(r.assessed_at),
    }));
  }

  public insertMarAdministration(m: MarAdministrationRecord): void {
    this.db
      .prepare(
        `INSERT INTO mar_administrations (id, prescription_id, patient_id, drug_code, dose_label, route,
         expected_batch_number, scheduled_at, administered_at, status, barcode_scanned, nurse_id, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        m.id, m.prescriptionId, m.patientId, m.drugCode, m.doseLabel, m.route,
        m.expectedBatchNumber, m.scheduledAt, m.administeredAt, m.status,
        m.barcodeScanned, m.nurseId, m.notes,
      );
  }

  public getMarEntry(marId: string): MarAdministrationRecord | null {
    const r = this.db.prepare('SELECT * FROM mar_administrations WHERE id = ?').get(marId) as
      | Record<string, unknown>
      | undefined;
    return r ? this.mapMarRow(r) : null;
  }

  public updateMarEntry(params: {
    id: string;
    status: MarStatus;
    administeredAt: string | null;
    barcodeScanned: string | null;
    nurseId: string | null;
    notes: string;
  }): void {
    this.db
      .prepare('UPDATE mar_administrations SET status = ?, administered_at = ?, barcode_scanned = ?, nurse_id = ?, notes = ? WHERE id = ?')
      .run(params.status, params.administeredAt, params.barcodeScanned, params.nurseId, params.notes, params.id);
  }

  public listMarEntries(patientId?: string): MarAdministrationRecord[] {
    const rows = (patientId
      ? this.db.prepare('SELECT * FROM mar_administrations WHERE patient_id = ? ORDER BY scheduled_at ASC').all(patientId)
      : this.db.prepare('SELECT * FROM mar_administrations ORDER BY scheduled_at ASC LIMIT 150').all()
    ) as Record<string, unknown>[];
    return rows.map((r) => this.mapMarRow(r));
  }

  public listScheduledMarEntries(): MarAdministrationRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM mar_administrations WHERE status = 'SCHEDULED' ORDER BY scheduled_at ASC")
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapMarRow(r));
  }

  private mapMarRow(r: Record<string, unknown>): MarAdministrationRecord {
    return {
      id: String(r.id), prescriptionId: r.prescription_id ? String(r.prescription_id) : null,
      patientId: String(r.patient_id), drugCode: String(r.drug_code), doseLabel: String(r.dose_label),
      route: r.route as MarRoute,
      expectedBatchNumber: r.expected_batch_number ? String(r.expected_batch_number) : null,
      scheduledAt: String(r.scheduled_at),
      administeredAt: r.administered_at ? String(r.administered_at) : null,
      status: r.status as MarStatus,
      barcodeScanned: r.barcode_scanned ? String(r.barcode_scanned) : null,
      nurseId: r.nurse_id ? String(r.nurse_id) : null, notes: String(r.notes),
    };
  }

  public insertDoctorSchedule(s: DoctorScheduleRecord): void {
    this.db
      .prepare(
        `INSERT INTO doctor_schedules (id, clinician_id, clinician_name, department, day_of_week,
         start_time, end_time, slot_minutes, buffer_minutes, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        s.id, s.clinicianId, s.clinicianName, s.department, s.dayOfWeek,
        s.startTime, s.endTime, s.slotMinutes, s.bufferMinutes, s.active ? 1 : 0,
      );
  }

  public listDoctorSchedules(clinicianId?: string): DoctorScheduleRecord[] {
    const rows = (clinicianId
      ? this.db.prepare('SELECT * FROM doctor_schedules WHERE clinician_id = ? AND active = 1 ORDER BY day_of_week, start_time').all(clinicianId)
      : this.db.prepare('SELECT * FROM doctor_schedules WHERE active = 1 ORDER BY clinician_id, day_of_week, start_time').all()
    ) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), clinicianId: String(r.clinician_id), clinicianName: String(r.clinician_name),
      department: String(r.department), dayOfWeek: Number(r.day_of_week),
      startTime: String(r.start_time), endTime: String(r.end_time),
      slotMinutes: Number(r.slot_minutes), bufferMinutes: Number(r.buffer_minutes),
      active: Number(r.active) === 1,
    }));
  }

  public insertAppointment(a: AppointmentRecord): void {
    this.db
      .prepare(
        `INSERT INTO appointments (id, patient_id, clinician_id, department, start_at, end_at,
         priority, status, displaced_by_appointment_id, reason, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        a.id, a.patientId, a.clinicianId, a.department, a.startAt, a.endAt,
        a.priority, a.status, a.displacedByAppointmentId, a.reason, a.createdBy, a.createdAt,
      );
  }

  public updateAppointmentStatus(
    appointmentId: string,
    status: AppointmentStatus,
    displacedByAppointmentId: string | null = null,
  ): void {
    this.db
      .prepare('UPDATE appointments SET status = ?, displaced_by_appointment_id = ? WHERE id = ?')
      .run(status, displacedByAppointmentId, appointmentId);
  }

  public listAppointments(clinicianId?: string): AppointmentRecord[] {
    const rows = (clinicianId
      ? this.db.prepare('SELECT * FROM appointments WHERE clinician_id = ? ORDER BY start_at ASC').all(clinicianId)
      : this.db.prepare('SELECT * FROM appointments ORDER BY start_at ASC LIMIT 200').all()
    ) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), patientId: String(r.patient_id), clinicianId: String(r.clinician_id),
      department: String(r.department), startAt: String(r.start_at), endAt: String(r.end_at),
      priority: r.priority as AppointmentPriority, status: r.status as AppointmentStatus,
      displacedByAppointmentId: r.displaced_by_appointment_id ? String(r.displaced_by_appointment_id) : null,
      reason: String(r.reason), createdBy: String(r.created_by), createdAt: String(r.created_at),
    }));
  }

  public insertRebookingQueueItem(item: RebookingQueueItem): void {
    this.db
      .prepare(
        `INSERT INTO rebooking_queue (id, displaced_appointment_id, patient_id, original_clinician_id,
         priority_rank, status, rebooked_appointment_id, created_at, resolved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        item.id, item.displacedAppointmentId, item.patientId, item.originalClinicianId,
        item.priorityRank, item.status, item.rebookedAppointmentId, item.createdAt, item.resolvedAt,
      );
  }

  public listRebookingQueue(statusFilter?: 'PENDING' | 'REBOOKED' | 'RESOLVED'): RebookingQueueItem[] {
    const rows = (statusFilter
      ? this.db.prepare('SELECT * FROM rebooking_queue WHERE status = ? ORDER BY priority_rank ASC, created_at ASC').all(statusFilter)
      : this.db.prepare('SELECT * FROM rebooking_queue ORDER BY priority_rank ASC, created_at ASC').all()
    ) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), displacedAppointmentId: String(r.displaced_appointment_id),
      patientId: String(r.patient_id), originalClinicianId: String(r.original_clinician_id),
      priorityRank: Number(r.priority_rank), status: r.status as 'PENDING' | 'REBOOKED' | 'RESOLVED',
      rebookedAppointmentId: r.rebooked_appointment_id ? String(r.rebooked_appointment_id) : null,
      createdAt: String(r.created_at), resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    }));
  }

  public resolveRebookingQueueItem(id: string, rebookedAppointmentId: string, resolvedAt: string): void {
    this.db
      .prepare("UPDATE rebooking_queue SET status = 'REBOOKED', rebooked_appointment_id = ?, resolved_at = ? WHERE id = ?")
      .run(rebookedAppointmentId, resolvedAt, id);
  }

  public insertInsuranceClaim(c: InsuranceClaimRecord): void {
    this.db
      .prepare(
        `INSERT INTO insurance_claims (id, patient_id, admission_id, payer_code, service_date, primary_icd10,
         secondary_icd10_json, cpt_codes_json, billed_amount_minor, allowed_amount_minor, clean_claim_score,
         scrub_status, scrub_issues_json, duplicate_fingerprint, submitted_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        c.id, c.patientId, c.admissionId, c.payerCode, c.serviceDate, c.primaryIcd10,
        JSON.stringify(c.secondaryIcd10), JSON.stringify(c.cptCodes), c.billedAmountMinor,
        c.allowedAmountMinor, c.cleanClaimScore, c.scrubStatus, JSON.stringify(c.scrubIssues),
        c.duplicateFingerprint, c.submittedBy, c.createdAt, c.updatedAt,
      );
  }

  public findExistingClaimByFingerprint(fingerprint: string): InsuranceClaimRecord | null {
    const r = this.db
      .prepare("SELECT * FROM insurance_claims WHERE duplicate_fingerprint = ? AND scrub_status <> 'REJECTED' LIMIT 1")
      .get(fingerprint) as Record<string, unknown> | undefined;
    return r ? this.mapClaimRow(r) : null;
  }

  public listInsuranceClaims(patientId?: string): InsuranceClaimRecord[] {
    const rows = (patientId
      ? this.db.prepare('SELECT * FROM insurance_claims WHERE patient_id = ? ORDER BY created_at DESC').all(patientId)
      : this.db.prepare('SELECT * FROM insurance_claims ORDER BY created_at DESC LIMIT 100').all()
    ) as Record<string, unknown>[];
    return rows.map((r) => this.mapClaimRow(r));
  }

  private mapClaimRow(r: Record<string, unknown>): InsuranceClaimRecord {
    return {
      id: String(r.id), patientId: String(r.patient_id),
      admissionId: r.admission_id ? String(r.admission_id) : null,
      payerCode: String(r.payer_code), serviceDate: String(r.service_date), primaryIcd10: String(r.primary_icd10),
      secondaryIcd10: JSON.parse(String(r.secondary_icd10_json)) as string[],
      cptCodes: JSON.parse(String(r.cpt_codes_json)) as string[],
      billedAmountMinor: Number(r.billed_amount_minor), allowedAmountMinor: Number(r.allowed_amount_minor),
      cleanClaimScore: Number(r.clean_claim_score), scrubStatus: r.scrub_status as ClaimScrubStatus,
      scrubIssues: JSON.parse(String(r.scrub_issues_json)) as ClaimScrubIssue[],
      duplicateFingerprint: String(r.duplicate_fingerprint), submittedBy: String(r.submitted_by),
      createdAt: String(r.created_at), updatedAt: String(r.updated_at),
    };
  }
}
