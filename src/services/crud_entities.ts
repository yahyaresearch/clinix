import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  BedRecord,
  BedStatus,
  BiologicalSex,
  CareTier,
  PatientRecord,
} from '../types.ts';
import type { ClinixStorage } from '../storage.ts';

export type ClinicianRole =
  | 'DOCTOR'
  | 'NURSE'
  | 'PHARMACIST'
  | 'LAB_TECH'
  | 'BILLING_ADMIN'
  | 'HOUSEKEEPING';

export interface DepartmentRecord {
  id: string;
  code: string;
  name: string;
  floorWing: string;
  headClinicianName: string;
  phoneExtension: string;
  bedCapacity: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ClinicianRecord {
  id: string;
  employeeCode: string;
  fullName: string;
  role: ClinicianRole;
  specialty: string;
  departmentId: string | null;
  licenseNumber: string;
  contactEmail: string;
  onDuty: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePatientInput {
  mrn: string;
  fullName: string;
  dateOfBirth: string;
  biologicalSex: BiologicalSex;
  allergies?: string[];
  insuranceDeductibleRemainingMinor?: number;
  insuranceCopayBps?: number;
}

export interface UpdatePatientInput {
  fullName?: string;
  dateOfBirth?: string;
  biologicalSex?: BiologicalSex;
  allergies?: string[];
  insuranceDeductibleRemainingMinor?: number;
  insuranceCopayBps?: number;
}

export interface CreateBedInput {
  wardCode: string;
  bedNumber: string;
  careTier: CareTier;
  hourlyRateMinor: number;
  status?: BedStatus;
}

export interface UpdateBedInput {
  wardCode?: string;
  bedNumber?: string;
  careTier?: CareTier;
  hourlyRateMinor?: number;
  status?: BedStatus;
}

export interface CreateDepartmentInput {
  code: string;
  name: string;
  floorWing: string;
  headClinicianName: string;
  phoneExtension: string;
  bedCapacity?: number;
  active?: boolean;
}

export interface UpdateDepartmentInput {
  code?: string;
  name?: string;
  floorWing?: string;
  headClinicianName?: string;
  phoneExtension?: string;
  bedCapacity?: number;
  active?: boolean;
}

export interface CreateClinicianInput {
  employeeCode: string;
  fullName: string;
  role: ClinicianRole;
  specialty: string;
  departmentId?: string | null;
  licenseNumber: string;
  contactEmail: string;
  onDuty?: boolean;
}

export interface UpdateClinicianInput {
  fullName?: string;
  role?: ClinicianRole;
  specialty?: string;
  departmentId?: string | null;
  licenseNumber?: string;
  contactEmail?: string;
  onDuty?: boolean;
}

/**
 * Simple Create, Read, Update, Delete (CRUD) service for core HMIS entities:
 * Patients, Beds, Hospital Departments, and Clinicians.
 */
export class CrudEntityService {
  private readonly storage: ClinixStorage;
  private readonly db: DatabaseSync;

  constructor(storage: ClinixStorage) {
    this.storage = storage;
    this.db = storage.getDatabase();
  }

  // ---------------------------------------------------------------------------
  // Patients CRUD
  // ---------------------------------------------------------------------------

  public listPatients(): PatientRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM patients ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];
    return rows.map((row) => this.mapPatient(row));
  }

  public getPatient(id: string): PatientRecord | null {
    const row = this.db
      .prepare('SELECT * FROM patients WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapPatient(row) : null;
  }

  public createPatient(input: CreatePatientInput, actorId: string, actorRole: string): PatientRecord {
    const record: PatientRecord = {
      id: randomUUID(),
      mrn: input.mrn.trim(),
      fullName: input.fullName.trim(),
      dateOfBirth: input.dateOfBirth,
      biologicalSex: input.biologicalSex,
      allergies: input.allergies ?? [],
      insuranceDeductibleRemainingMinor: input.insuranceDeductibleRemainingMinor ?? 0,
      insuranceCopayBps: input.insuranceCopayBps ?? 2000,
      createdAt: new Date().toISOString(),
    };
    this.storage.insertPatient(record, actorId, actorRole);
    return record;
  }

  public updatePatient(id: string, input: UpdatePatientInput): PatientRecord | null {
    const existing = this.getPatient(id);
    if (!existing) return null;

    const updated: PatientRecord = {
      ...existing,
      fullName: input.fullName !== undefined ? input.fullName.trim() : existing.fullName,
      dateOfBirth: input.dateOfBirth !== undefined ? input.dateOfBirth : existing.dateOfBirth,
      biologicalSex: input.biologicalSex !== undefined ? input.biologicalSex : existing.biologicalSex,
      allergies: input.allergies !== undefined ? input.allergies : existing.allergies,
      insuranceDeductibleRemainingMinor:
        input.insuranceDeductibleRemainingMinor !== undefined
          ? input.insuranceDeductibleRemainingMinor
          : existing.insuranceDeductibleRemainingMinor,
      insuranceCopayBps:
        input.insuranceCopayBps !== undefined ? input.insuranceCopayBps : existing.insuranceCopayBps,
    };

    this.db
      .prepare(
        `UPDATE patients
         SET full_name = ?, date_of_birth = ?, biological_sex = ?, allergies_json = ?,
             insurance_deductible_remaining_minor = ?, insurance_copay_bps = ?
         WHERE id = ?`,
      )
      .run(
        updated.fullName,
        updated.dateOfBirth,
        updated.biologicalSex,
        JSON.stringify(updated.allergies),
        updated.insuranceDeductibleRemainingMinor,
        updated.insuranceCopayBps,
        id,
      );

    return updated;
  }

  public deletePatient(id: string): boolean {
    const res = this.db.prepare('DELETE FROM patients WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // ---------------------------------------------------------------------------
  // Beds CRUD
  // ---------------------------------------------------------------------------

  public listBeds(): BedRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM beds ORDER BY ward_code ASC, bed_number ASC')
      .all() as Record<string, unknown>[];
    return rows.map((row) => this.mapBed(row));
  }

  public getBed(id: string): BedRecord | null {
    const row = this.db
      .prepare('SELECT * FROM beds WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapBed(row) : null;
  }

  public createBed(input: CreateBedInput): BedRecord {
    const record: BedRecord = {
      id: randomUUID(),
      wardCode: input.wardCode.trim(),
      bedNumber: input.bedNumber.trim(),
      careTier: input.careTier,
      hourlyRateMinor: input.hourlyRateMinor,
      status: input.status ?? 'AVAILABLE',
      currentAdmissionId: null,
    };

    this.db
      .prepare(
        `INSERT INTO beds (id, ward_code, bed_number, care_tier, hourly_rate_minor, status, current_admission_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.wardCode,
        record.bedNumber,
        record.careTier,
        record.hourlyRateMinor,
        record.status,
        record.currentAdmissionId,
      );

    return record;
  }

  public updateBed(id: string, input: UpdateBedInput): BedRecord | null {
    const existing = this.getBed(id);
    if (!existing) return null;

    const updated: BedRecord = {
      ...existing,
      wardCode: input.wardCode !== undefined ? input.wardCode.trim() : existing.wardCode,
      bedNumber: input.bedNumber !== undefined ? input.bedNumber.trim() : existing.bedNumber,
      careTier: input.careTier !== undefined ? input.careTier : existing.careTier,
      hourlyRateMinor: input.hourlyRateMinor !== undefined ? input.hourlyRateMinor : existing.hourlyRateMinor,
      status: input.status !== undefined ? input.status : existing.status,
    };

    this.db
      .prepare(
        `UPDATE beds
         SET ward_code = ?, bed_number = ?, care_tier = ?, hourly_rate_minor = ?, status = ?
         WHERE id = ?`,
      )
      .run(updated.wardCode, updated.bedNumber, updated.careTier, updated.hourlyRateMinor, updated.status, id);

    return updated;
  }

  public deleteBed(id: string): boolean {
    const res = this.db.prepare('DELETE FROM beds WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // ---------------------------------------------------------------------------
  // Departments CRUD
  // ---------------------------------------------------------------------------

  public listDepartments(): DepartmentRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM hospital_departments ORDER BY code ASC')
      .all() as Record<string, unknown>[];
    return rows.map((row) => this.mapDepartment(row));
  }

  public getDepartment(id: string): DepartmentRecord | null {
    const row = this.db
      .prepare('SELECT * FROM hospital_departments WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapDepartment(row) : null;
  }

  public createDepartment(input: CreateDepartmentInput): DepartmentRecord {
    const now = new Date().toISOString();
    const record: DepartmentRecord = {
      id: randomUUID(),
      code: input.code.trim().toUpperCase(),
      name: input.name.trim(),
      floorWing: input.floorWing.trim(),
      headClinicianName: input.headClinicianName.trim(),
      phoneExtension: input.phoneExtension.trim(),
      bedCapacity: input.bedCapacity ?? 0,
      active: input.active ?? true,
      createdAt: now,
      updatedAt: now,
    };

    this.db
      .prepare(
        `INSERT INTO hospital_departments
         (id, code, name, floor_wing, head_clinician_name, phone_extension, bed_capacity, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.code,
        record.name,
        record.floorWing,
        record.headClinicianName,
        record.phoneExtension,
        record.bedCapacity,
        record.active ? 1 : 0,
        record.createdAt,
        record.updatedAt,
      );

    return record;
  }

  public updateDepartment(id: string, input: UpdateDepartmentInput): DepartmentRecord | null {
    const existing = this.getDepartment(id);
    if (!existing) return null;

    const updated: DepartmentRecord = {
      ...existing,
      code: input.code !== undefined ? input.code.trim().toUpperCase() : existing.code,
      name: input.name !== undefined ? input.name.trim() : existing.name,
      floorWing: input.floorWing !== undefined ? input.floorWing.trim() : existing.floorWing,
      headClinicianName:
        input.headClinicianName !== undefined ? input.headClinicianName.trim() : existing.headClinicianName,
      phoneExtension: input.phoneExtension !== undefined ? input.phoneExtension.trim() : existing.phoneExtension,
      bedCapacity: input.bedCapacity !== undefined ? input.bedCapacity : existing.bedCapacity,
      active: input.active !== undefined ? input.active : existing.active,
      updatedAt: new Date().toISOString(),
    };

    this.db
      .prepare(
        `UPDATE hospital_departments
         SET code = ?, name = ?, floor_wing = ?, head_clinician_name = ?,
             phone_extension = ?, bed_capacity = ?, active = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        updated.code,
        updated.name,
        updated.floorWing,
        updated.headClinicianName,
        updated.phoneExtension,
        updated.bedCapacity,
        updated.active ? 1 : 0,
        updated.updatedAt,
        id,
      );

    return updated;
  }

  public deleteDepartment(id: string): boolean {
    const res = this.db.prepare('DELETE FROM hospital_departments WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // ---------------------------------------------------------------------------
  // Clinicians CRUD
  // ---------------------------------------------------------------------------

  public listClinicians(): ClinicianRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM clinician_directory ORDER BY full_name ASC')
      .all() as Record<string, unknown>[];
    return rows.map((row) => this.mapClinician(row));
  }

  public getClinician(id: string): ClinicianRecord | null {
    const row = this.db
      .prepare('SELECT * FROM clinician_directory WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapClinician(row) : null;
  }

  public createClinician(input: CreateClinicianInput): ClinicianRecord {
    const now = new Date().toISOString();
    const record: ClinicianRecord = {
      id: randomUUID(),
      employeeCode: input.employeeCode.trim().toUpperCase(),
      fullName: input.fullName.trim(),
      role: input.role,
      specialty: input.specialty.trim(),
      departmentId: input.departmentId ?? null,
      licenseNumber: input.licenseNumber.trim(),
      contactEmail: input.contactEmail.trim(),
      onDuty: input.onDuty ?? true,
      createdAt: now,
      updatedAt: now,
    };

    this.db
      .prepare(
        `INSERT INTO clinician_directory
         (id, employee_code, full_name, role, specialty, department_id, license_number, contact_email, on_duty, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.employeeCode,
        record.fullName,
        record.role,
        record.specialty,
        record.departmentId,
        record.licenseNumber,
        record.contactEmail,
        record.onDuty ? 1 : 0,
        record.createdAt,
        record.updatedAt,
      );

    return record;
  }

  public updateClinician(id: string, input: UpdateClinicianInput): ClinicianRecord | null {
    const existing = this.getClinician(id);
    if (!existing) return null;

    const updated: ClinicianRecord = {
      ...existing,
      fullName: input.fullName !== undefined ? input.fullName.trim() : existing.fullName,
      role: input.role !== undefined ? input.role : existing.role,
      specialty: input.specialty !== undefined ? input.specialty.trim() : existing.specialty,
      departmentId: input.departmentId !== undefined ? input.departmentId : existing.departmentId,
      licenseNumber: input.licenseNumber !== undefined ? input.licenseNumber.trim() : existing.licenseNumber,
      contactEmail: input.contactEmail !== undefined ? input.contactEmail.trim() : existing.contactEmail,
      onDuty: input.onDuty !== undefined ? input.onDuty : existing.onDuty,
      updatedAt: new Date().toISOString(),
    };

    this.db
      .prepare(
        `UPDATE clinician_directory
         SET full_name = ?, role = ?, specialty = ?, department_id = ?,
             license_number = ?, contact_email = ?, on_duty = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        updated.fullName,
        updated.role,
        updated.specialty,
        updated.departmentId,
        updated.licenseNumber,
        updated.contactEmail,
        updated.onDuty ? 1 : 0,
        updated.updatedAt,
        id,
      );

    return updated;
  }

  public deleteClinician(id: string): boolean {
    const res = this.db.prepare('DELETE FROM clinician_directory WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // ---------------------------------------------------------------------------
  // Row Mappers
  // ---------------------------------------------------------------------------

  private mapPatient(row: Record<string, unknown>): PatientRecord {
    return {
      id: String(row.id),
      mrn: String(row.mrn),
      fullName: String(row.full_name),
      dateOfBirth: String(row.date_of_birth),
      biologicalSex: String(row.biological_sex) as BiologicalSex,
      allergies: JSON.parse(String(row.allergies_json ?? '[]')) as string[],
      insuranceDeductibleRemainingMinor: Number(row.insurance_deductible_remaining_minor ?? 0),
      insuranceCopayBps: Number(row.insurance_copay_bps ?? 2000),
      createdAt: String(row.created_at),
    };
  }

  private mapBed(row: Record<string, unknown>): BedRecord {
    return {
      id: String(row.id),
      wardCode: String(row.ward_code),
      bedNumber: String(row.bed_number),
      careTier: String(row.care_tier) as CareTier,
      hourlyRateMinor: Number(row.hourly_rate_minor),
      status: String(row.status) as BedStatus,
      currentAdmissionId: row.current_admission_id ? String(row.current_admission_id) : null,
    };
  }

  private mapDepartment(row: Record<string, unknown>): DepartmentRecord {
    return {
      id: String(row.id),
      code: String(row.code),
      name: String(row.name),
      floorWing: String(row.floor_wing),
      headClinicianName: String(row.head_clinician_name),
      phoneExtension: String(row.phone_extension),
      bedCapacity: Number(row.bed_capacity),
      active: Number(row.active) === 1,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapClinician(row: Record<string, unknown>): ClinicianRecord {
    return {
      id: String(row.id),
      employeeCode: String(row.employee_code),
      fullName: String(row.full_name),
      role: String(row.role) as ClinicianRole,
      specialty: String(row.specialty),
      departmentId: row.department_id ? String(row.department_id) : null,
      licenseNumber: String(row.license_number),
      contactEmail: String(row.contact_email),
      onDuty: Number(row.on_duty) === 1,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }
}
