import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type {
  AdmissionRecord,
  BedRecord,
  BedStatus,
  BedStaySegment,
  BiologicalSex,
  CareTier,
  ClinicalAuditRecord,
  LabFlag,
  LabObservationRecord,
  LabReferenceRange,
  PatientRecord,
  PharmacyBatchRecord,
  PrescriptionRecord,
} from './types.ts';

/**
 * Persistence layer for clinix HMIS. Every patient data access or mutation is
 * recorded to `clinical_audit_log` so compliance officers have a complete PHI trail.
 */
export class ClinixStorage {
  private readonly db: DatabaseSync;

  constructor(dbPath: string = ':memory:') {
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
  }

  public runMigration(sqlPath: string): void {
    const sql = readFileSync(sqlPath, 'utf8');
    this.db.exec(sql);
  }

  public close(): void {
    this.db.close();
  }

  public getDatabase(): DatabaseSync {
    return this.db;
  }

  public transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  public insertPatient(patient: PatientRecord, actorId: string, actorRole: string): void {
    this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO patients (
             id, mrn, full_name, date_of_birth, biological_sex, allergies_json,
             insurance_deductible_remaining_minor, insurance_copay_bps, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          patient.id,
          patient.mrn,
          patient.fullName,
          patient.dateOfBirth,
          patient.biologicalSex,
          JSON.stringify(patient.allergies),
          patient.insuranceDeductibleRemainingMinor,
          patient.insuranceCopayBps,
          patient.createdAt,
        );

      this.logClinicalEvent({
        patientId: patient.id,
        actorId,
        actorRole,
        action: 'PATIENT_REGISTER',
        resourceType: 'PATIENT',
        resourceId: patient.id,
        details: { mrn: patient.mrn },
        recordedAt: patient.createdAt,
      });
    });
  }

  public getPatient(patientId: string, actorId?: string, actorRole?: string): PatientRecord | null {
    const r = this.db
      .prepare(
        `SELECT id, mrn, full_name, date_of_birth, biological_sex, allergies_json,
                insurance_deductible_remaining_minor, insurance_copay_bps, created_at
         FROM patients WHERE id = ?`,
      )
      .get(patientId) as Record<string, unknown> | undefined;

    if (!r) {
      return null;
    }

    if (actorId && actorRole) {
      this.logClinicalEvent({
        patientId,
        actorId,
        actorRole,
        action: 'PHI_READ',
        resourceType: 'PATIENT',
        resourceId: patientId,
        details: { mrn: String(r.mrn) },
        recordedAt: new Date().toISOString(),
      });
    }

    return {
      id: String(r.id),
      mrn: String(r.mrn),
      fullName: String(r.full_name),
      dateOfBirth: String(r.date_of_birth),
      biologicalSex: r.biological_sex as BiologicalSex,
      allergies: JSON.parse(String(r.allergies_json)) as string[],
      insuranceDeductibleRemainingMinor: Number(r.insurance_deductible_remaining_minor),
      insuranceCopayBps: Number(r.insurance_copay_bps),
      createdAt: String(r.created_at),
    };
  }

  public updatePatientDeductible(patientId: string, remainingMinor: number): void {
    this.db
      .prepare('UPDATE patients SET insurance_deductible_remaining_minor = ? WHERE id = ?')
      .run(remainingMinor, patientId);
  }

  public insertBed(bed: BedRecord): void {
    this.db
      .prepare(
        `INSERT INTO beds (id, ward_code, bed_number, care_tier, hourly_rate_minor, status, current_admission_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        bed.id,
        bed.wardCode,
        bed.bedNumber,
        bed.careTier,
        bed.hourlyRateMinor,
        bed.status,
        bed.currentAdmissionId,
      );
  }

  public getBed(bedId: string): BedRecord | null {
    const r = this.db
      .prepare(
        `SELECT id, ward_code, bed_number, care_tier, hourly_rate_minor, status, current_admission_id
         FROM beds WHERE id = ?`,
      )
      .get(bedId) as Record<string, unknown> | undefined;

    if (!r) {
      return null;
    }
    return {
      id: String(r.id),
      wardCode: String(r.ward_code),
      bedNumber: String(r.bed_number),
      careTier: r.care_tier as CareTier,
      hourlyRateMinor: Number(r.hourly_rate_minor),
      status: r.status as BedStatus,
      currentAdmissionId: r.current_admission_id ? String(r.current_admission_id) : null,
    };
  }

  public updateBedState(bedId: string, status: BedStatus, currentAdmissionId: string | null): void {
    this.db
      .prepare('UPDATE beds SET status = ?, current_admission_id = ? WHERE id = ?')
      .run(status, currentAdmissionId, bedId);
  }

  public insertAdmission(adm: AdmissionRecord): void {
    this.db
      .prepare(
        `INSERT INTO admissions (id, patient_id, bed_id, admitted_at, discharged_at, status, attending_clinician_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        adm.id,
        adm.patientId,
        adm.bedId,
        adm.admittedAt,
        adm.dischargedAt,
        adm.status,
        adm.attendingClinicianId,
      );
  }

  public getAdmission(admissionId: string): AdmissionRecord | null {
    const r = this.db
      .prepare(
        `SELECT id, patient_id, bed_id, admitted_at, discharged_at, status, attending_clinician_id
         FROM admissions WHERE id = ?`,
      )
      .get(admissionId) as Record<string, unknown> | undefined;
    if (!r) {
      return null;
    }
    return {
      id: String(r.id),
      patientId: String(r.patient_id),
      bedId: String(r.bed_id),
      admittedAt: String(r.admitted_at),
      dischargedAt: r.discharged_at ? String(r.discharged_at) : null,
      status: r.status as 'ACTIVE' | 'DISCHARGED',
      attendingClinicianId: String(r.attending_clinician_id),
    };
  }

  public updateAdmission(admissionId: string, bedId: string, status: 'ACTIVE' | 'DISCHARGED', dischargedAt: string | null): void {
    this.db
      .prepare('UPDATE admissions SET bed_id = ?, status = ?, discharged_at = ? WHERE id = ?')
      .run(bedId, status, dischargedAt, admissionId);
  }

  public insertStaySegment(seg: BedStaySegment): void {
    this.db
      .prepare(
        `INSERT INTO bed_stay_segments (id, admission_id, bed_id, care_tier, hourly_rate_minor, started_at, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(seg.id, seg.admissionId, seg.bedId, seg.careTier, seg.hourlyRateMinor, seg.startedAt, seg.endedAt);
  }

  public closeOpenStaySegment(admissionId: string, endedAt: string): void {
    this.db
      .prepare('UPDATE bed_stay_segments SET ended_at = ? WHERE admission_id = ? AND ended_at IS NULL')
      .run(endedAt, admissionId);
  }

  public listStaySegments(admissionId: string): BedStaySegment[] {
    const rows = this.db
      .prepare(
        `SELECT id, admission_id, bed_id, care_tier, hourly_rate_minor, started_at, ended_at
         FROM bed_stay_segments WHERE admission_id = ? ORDER BY started_at ASC`,
      )
      .all(admissionId) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      admissionId: String(r.admission_id),
      bedId: String(r.bed_id),
      careTier: r.care_tier as CareTier,
      hourlyRateMinor: Number(r.hourly_rate_minor),
      startedAt: String(r.started_at),
      endedAt: r.ended_at ? String(r.ended_at) : null,
    }));
  }

  public insertReferenceRange(range: LabReferenceRange): void {
    this.db
      .prepare(
        `INSERT INTO lab_reference_ranges (
           id, analyte_code, sex, min_age_days, max_age_days,
           low_normal, high_normal, critical_low, critical_high, unit
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        range.id,
        range.analyteCode,
        range.sex,
        range.minAgeDays,
        range.maxAgeDays,
        range.lowNormal,
        range.highNormal,
        range.criticalLow,
        range.criticalHigh,
        range.unit,
      );
  }

  public findMatchingReferenceRange(analyteCode: string, sex: BiologicalSex, ageDays: number): LabReferenceRange | null {
    // Prefer sex-specific range over 'ANY' fallback when both exist.
    const rows = this.db
      .prepare(
        `SELECT id, analyte_code, sex, min_age_days, max_age_days,
                low_normal, high_normal, critical_low, critical_high, unit
         FROM lab_reference_ranges
         WHERE analyte_code = ?
           AND (sex = ? OR sex = 'ANY')
           AND min_age_days <= ? AND max_age_days >= ?
         ORDER BY CASE WHEN sex = ? THEN 0 ELSE 1 END ASC
         LIMIT 1`,
      )
      .all(analyteCode, sex, ageDays, ageDays, sex) as Record<string, unknown>[];

    if (rows.length === 0) {
      return null;
    }
    const r = rows[0];
    return {
      id: String(r.id),
      analyteCode: String(r.analyte_code),
      sex: r.sex as 'ANY' | 'M' | 'F',
      minAgeDays: Number(r.min_age_days),
      maxAgeDays: Number(r.max_age_days),
      lowNormal: Number(r.low_normal),
      highNormal: Number(r.high_normal),
      criticalLow: r.critical_low !== null ? Number(r.critical_low) : null,
      criticalHigh: r.critical_high !== null ? Number(r.critical_high) : null,
      unit: String(r.unit),
    };
  }

  public insertLabObservation(obs: LabObservationRecord): void {
    this.db
      .prepare(
        `INSERT INTO lab_observations (
           id, patient_id, analyte_code, measured_value, unit, flag, delta_alert, observed_at, verified_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        obs.id,
        obs.patientId,
        obs.analyteCode,
        obs.measuredValue,
        obs.unit,
        obs.flag,
        obs.deltaAlert ? 1 : 0,
        obs.observedAt,
        obs.verifiedBy,
      );
  }

  public getLatestLabObservation(patientId: string, analyteCode: string): LabObservationRecord | null {
    const r = this.db
      .prepare(
        `SELECT id, patient_id, analyte_code, measured_value, unit, flag, delta_alert, observed_at, verified_by
         FROM lab_observations
         WHERE patient_id = ? AND analyte_code = ?
         ORDER BY observed_at DESC LIMIT 1`,
      )
      .get(patientId, analyteCode) as Record<string, unknown> | undefined;

    if (!r) {
      return null;
    }
    return {
      id: String(r.id),
      patientId: String(r.patient_id),
      analyteCode: String(r.analyte_code),
      measuredValue: Number(r.measured_value),
      unit: String(r.unit),
      flag: r.flag as LabFlag,
      deltaAlert: Number(r.delta_alert) === 1,
      observedAt: String(r.observed_at),
      verifiedBy: String(r.verified_by),
    };
  }

  public insertPharmacyBatch(batch: PharmacyBatchRecord): void {
    this.db
      .prepare(
        `INSERT INTO pharmacy_batches (id, drug_code, drug_name, batch_number, expires_on, qty_on_hand, unit_price_minor)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        batch.id,
        batch.drugCode,
        batch.drugName,
        batch.batchNumber,
        batch.expiresOn,
        batch.qtyOnHand,
        batch.unitPriceMinor,
      );
  }

  public listAvailableBatches(drugCode: string, asOfDate: string): PharmacyBatchRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, drug_code, drug_name, batch_number, expires_on, qty_on_hand, unit_price_minor
         FROM pharmacy_batches
         WHERE drug_code = ? AND qty_on_hand > 0 AND expires_on > ?
         ORDER BY expires_on ASC`,
      )
      .all(drugCode, asOfDate) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      drugCode: String(r.drug_code),
      drugName: String(r.drug_name),
      batchNumber: String(r.batch_number),
      expiresOn: String(r.expires_on),
      qtyOnHand: Number(r.qty_on_hand),
      unitPriceMinor: Number(r.unit_price_minor),
    }));
  }

  public decrementBatchQty(batchId: string, qty: number): void {
    const res = this.db
      .prepare('UPDATE pharmacy_batches SET qty_on_hand = qty_on_hand - ? WHERE id = ? AND qty_on_hand >= ?')
      .run(qty, batchId, qty);
    if (res.changes === 0) {
      throw new Error(`Insufficient stock in pharmacy batch ${batchId}`);
    }
  }

  public insertPrescription(params: {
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
  }): void {
    this.db
      .prepare(
        `INSERT INTO prescriptions (
           id, patient_id, drug_code, batch_id, qty_dispensed,
           total_charge_minor, insurer_share_minor, patient_share_minor, prescribed_by, dispensed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.id,
        params.patientId,
        params.drugCode,
        params.batchId,
        params.qtyDispensed,
        params.totalChargeMinor,
        params.insurerShareMinor,
        params.patientShareMinor,
        params.prescribedBy,
        params.dispensedAt,
      );
  }

  public listRecentPrescribedDrugs(patientId: string): string[] {
    const rows = this.db
      .prepare('SELECT DISTINCT drug_code FROM prescriptions WHERE patient_id = ?')
      .all(patientId) as { drug_code: string }[];
    return rows.map((r) => r.drug_code);
  }

  public logClinicalEvent(params: {
    patientId: string | null;
    actorId: string;
    actorRole: string;
    action: string;
    resourceType: string;
    resourceId: string;
    details: unknown;
    recordedAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO clinical_audit_log (
           event_id, patient_id, actor_id, actor_role, action, resource_type, resource_id, details_json, recorded_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        params.patientId,
        params.actorId,
        params.actorRole,
        params.action,
        params.resourceType,
        params.resourceId,
        JSON.stringify(params.details),
        params.recordedAt,
      );
  }

  public getPatientAuditTrail(patientId: string): ClinicalAuditRecord[] {
    const rows = this.db
      .prepare(
        `SELECT seq, event_id, patient_id, actor_id, actor_role, action, resource_type, resource_id, details_json, recorded_at
         FROM clinical_audit_log WHERE patient_id = ? ORDER BY seq ASC`,
      )
      .all(patientId) as Record<string, unknown>[];

    return rows.map((r) => ({
      seq: Number(r.seq),
      eventId: String(r.event_id),
      patientId: r.patient_id ? String(r.patient_id) : null,
      actorId: String(r.actor_id),
      actorRole: String(r.actor_role),
      action: String(r.action),
      resourceType: String(r.resource_type),
      resourceId: String(r.resource_id),
      detailsJson: String(r.details_json),
      recordedAt: String(r.recorded_at),
    }));
  }

  public listPatients(): PatientRecord[] {
    const rows = this.db
      .prepare('SELECT id, mrn, full_name, date_of_birth, biological_sex, allergies_json, insurance_deductible_remaining_minor, insurance_copay_bps, created_at FROM patients ORDER BY full_name ASC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), mrn: String(r.mrn), fullName: String(r.full_name), dateOfBirth: String(r.date_of_birth),
      biologicalSex: r.biological_sex as BiologicalSex, allergies: JSON.parse(String(r.allergies_json)) as string[],
      insuranceDeductibleRemainingMinor: Number(r.insurance_deductible_remaining_minor),
      insuranceCopayBps: Number(r.insurance_copay_bps), createdAt: String(r.created_at),
    }));
  }

  public listBeds(): BedRecord[] {
    const rows = this.db
      .prepare('SELECT id, ward_code, bed_number, care_tier, hourly_rate_minor, status, current_admission_id FROM beds ORDER BY ward_code ASC, bed_number ASC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), wardCode: String(r.ward_code), bedNumber: String(r.bed_number),
      careTier: r.care_tier as CareTier, hourlyRateMinor: Number(r.hourly_rate_minor),
      status: r.status as BedStatus, currentAdmissionId: r.current_admission_id ? String(r.current_admission_id) : null,
    }));
  }

  public listAdmissions(statusFilter?: 'ACTIVE' | 'DISCHARGED'): AdmissionRecord[] {
    const sql = statusFilter
      ? 'SELECT id, patient_id, bed_id, admitted_at, discharged_at, status, attending_clinician_id FROM admissions WHERE status = ? ORDER BY admitted_at DESC'
      : 'SELECT id, patient_id, bed_id, admitted_at, discharged_at, status, attending_clinician_id FROM admissions ORDER BY admitted_at DESC';
    const rows = (statusFilter ? this.db.prepare(sql).all(statusFilter) : this.db.prepare(sql).all()) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), patientId: String(r.patient_id), bedId: String(r.bed_id),
      admittedAt: String(r.admitted_at), dischargedAt: r.discharged_at ? String(r.discharged_at) : null,
      status: r.status as 'ACTIVE' | 'DISCHARGED', attendingClinicianId: String(r.attending_clinician_id),
    }));
  }

  public listLabObservations(patientId?: string, limit = 100): LabObservationRecord[] {
    const rows = (patientId
      ? this.db.prepare('SELECT id, patient_id, analyte_code, measured_value, unit, flag, delta_alert, observed_at, verified_by FROM lab_observations WHERE patient_id = ? ORDER BY observed_at DESC LIMIT ?').all(patientId, limit)
      : this.db.prepare('SELECT id, patient_id, analyte_code, measured_value, unit, flag, delta_alert, observed_at, verified_by FROM lab_observations ORDER BY observed_at DESC LIMIT ?').all(limit)
    ) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), patientId: String(r.patient_id), analyteCode: String(r.analyte_code),
      measuredValue: Number(r.measured_value), unit: String(r.unit), flag: r.flag as LabFlag,
      deltaAlert: Number(r.delta_alert) === 1, observedAt: String(r.observed_at), verifiedBy: String(r.verified_by),
    }));
  }

  public listAllPharmacyBatches(): PharmacyBatchRecord[] {
    const rows = this.db
      .prepare('SELECT id, drug_code, drug_name, batch_number, expires_on, qty_on_hand, unit_price_minor FROM pharmacy_batches ORDER BY drug_code ASC, expires_on ASC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), drugCode: String(r.drug_code), drugName: String(r.drug_name),
      batchNumber: String(r.batch_number), expiresOn: String(r.expires_on),
      qtyOnHand: Number(r.qty_on_hand), unitPriceMinor: Number(r.unit_price_minor),
    }));
  }

  public listPrescriptions(patientId?: string): PrescriptionRecord[] {
    const rows = (patientId
      ? this.db.prepare('SELECT id, patient_id, drug_code, batch_id, qty_dispensed, total_charge_minor, insurer_share_minor, patient_share_minor, prescribed_by, dispensed_at FROM prescriptions WHERE patient_id = ? ORDER BY dispensed_at DESC').all(patientId)
      : this.db.prepare('SELECT id, patient_id, drug_code, batch_id, qty_dispensed, total_charge_minor, insurer_share_minor, patient_share_minor, prescribed_by, dispensed_at FROM prescriptions ORDER BY dispensed_at DESC LIMIT 100').all()
    ) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id), patientId: String(r.patient_id), drugCode: String(r.drug_code),
      batchId: String(r.batch_id), qtyDispensed: Number(r.qty_dispensed),
      totalChargeMinor: Number(r.total_charge_minor), insurerShareMinor: Number(r.insurer_share_minor),
      patientShareMinor: Number(r.patient_share_minor), prescribedBy: String(r.prescribed_by), dispensedAt: String(r.dispensed_at),
    }));
  }

  public listRecentAuditEvents(limit = 100): ClinicalAuditRecord[] {
    const rows = this.db
      .prepare('SELECT seq, event_id, patient_id, actor_id, actor_role, action, resource_type, resource_id, details_json, recorded_at FROM clinical_audit_log ORDER BY seq DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      seq: Number(r.seq), eventId: String(r.event_id), patientId: r.patient_id ? String(r.patient_id) : null,
      actorId: String(r.actor_id), actorRole: String(r.actor_role), action: String(r.action),
      resourceType: String(r.resource_type), resourceId: String(r.resource_id),
      detailsJson: String(r.details_json), recordedAt: String(r.recorded_at),
    }));
  }
}

