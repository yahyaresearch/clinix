import { randomUUID } from 'node:crypto';
import type { ClinixStorage } from './storage.ts';
import type { AdmissionRecord } from './types.ts';

export class BedLifecycleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BedLifecycleError';
  }
}

/**
 * Manages inpatient bed admission, intra-hospital ward transfers (e.g., General -> ICU),
 * sanitization turnaround state transitions, and hourly stay billing rollups.
 */
export class BedManagerService {
  private readonly storage: ClinixStorage;

  constructor(storage: ClinixStorage) {
    this.storage = storage;
  }

  public admitPatient(params: {
    patientId: string;
    bedId: string;
    admittedAtIso: string;
    attendingClinicianId: string;
    actorRole: string;
  }): AdmissionRecord {
    return this.storage.transaction(() => {
      const patient = this.storage.getPatient(params.patientId);
      if (!patient) {
        throw new BedLifecycleError(`Unknown patient ${params.patientId}`);
      }

      const bed = this.storage.getBed(params.bedId);
      if (!bed) {
        throw new BedLifecycleError(`Unknown bed ${params.bedId}`);
      }
      if (bed.status !== 'AVAILABLE') {
        throw new BedLifecycleError(`Bed ${bed.bedNumber} cannot accept admissions in status ${bed.status}`);
      }

      const admissionId = randomUUID();
      const admission: AdmissionRecord = {
        id: admissionId,
        patientId: params.patientId,
        bedId: params.bedId,
        admittedAt: params.admittedAtIso,
        dischargedAt: null,
        status: 'ACTIVE',
        attendingClinicianId: params.attendingClinicianId,
      };

      this.storage.insertAdmission(admission);
      this.storage.updateBedState(bed.id, 'OCCUPIED', admissionId);
      this.storage.insertStaySegment({
        id: randomUUID(),
        admissionId,
        bedId: bed.id,
        careTier: bed.careTier,
        hourlyRateMinor: bed.hourlyRateMinor,
        startedAt: params.admittedAtIso,
        endedAt: null,
      });

      this.storage.logClinicalEvent({
        patientId: params.patientId,
        actorId: params.attendingClinicianId,
        actorRole: params.actorRole,
        action: 'IPD_ADMIT',
        resourceType: 'ADMISSION',
        resourceId: admissionId,
        details: { bedId: bed.id, careTier: bed.careTier },
        recordedAt: params.admittedAtIso,
      });

      return admission;
    });
  }

  /**
   * Transfers an active inpatient to a different bed/care tier.
   * Places the vacated bed into SANITIZING state so housekeeping sign-off is
   * enforced before another patient can be placed there.
   */
  public transferBed(params: {
    admissionId: string;
    targetBedId: string;
    transferredAtIso: string;
    actorId: string;
    actorRole: string;
  }): void {
    this.storage.transaction(() => {
      const admission = this.storage.getAdmission(params.admissionId);
      if (!admission || admission.status !== 'ACTIVE') {
        throw new BedLifecycleError(`Admission ${params.admissionId} is not active`);
      }

      const targetBed = this.storage.getBed(params.targetBedId);
      if (!targetBed || targetBed.status !== 'AVAILABLE') {
        throw new BedLifecycleError(`Target bed ${params.targetBedId} is unavailable`);
      }

      const sourceBedId = admission.bedId;
      this.storage.closeOpenStaySegment(admission.id, params.transferredAtIso);
      this.storage.updateBedState(sourceBedId, 'SANITIZING', null);
      this.storage.updateBedState(targetBed.id, 'OCCUPIED', admission.id);
      this.storage.updateAdmission(admission.id, targetBed.id, 'ACTIVE', null);

      this.storage.insertStaySegment({
        id: randomUUID(),
        admissionId: admission.id,
        bedId: targetBed.id,
        careTier: targetBed.careTier,
        hourlyRateMinor: targetBed.hourlyRateMinor,
        startedAt: params.transferredAtIso,
        endedAt: null,
      });

      this.storage.logClinicalEvent({
        patientId: admission.patientId,
        actorId: params.actorId,
        actorRole: params.actorRole,
        action: 'BED_TRANSFER',
        resourceType: 'ADMISSION',
        resourceId: admission.id,
        details: { fromBedId: sourceBedId, toBedId: targetBed.id, newTier: targetBed.careTier },
        recordedAt: params.transferredAtIso,
      });
    });
  }

  public markBedSanitized(bedId: string, actorId: string): void {
    this.storage.transaction(() => {
      const bed = this.storage.getBed(bedId);
      if (!bed) {
        throw new BedLifecycleError(`Unknown bed ${bedId}`);
      }
      if (bed.status !== 'SANITIZING') {
        throw new BedLifecycleError(`Bed ${bed.bedNumber} is ${bed.status}, not SANITIZING`);
      }
      this.storage.updateBedState(bedId, 'AVAILABLE', null);
      this.storage.logClinicalEvent({
        patientId: null,
        actorId,
        actorRole: 'HOUSEKEEPING',
        action: 'BED_SANITIZED',
        resourceType: 'BED',
        resourceId: bedId,
        details: { bedNumber: bed.bedNumber },
        recordedAt: new Date().toISOString(),
      });
    });
  }

  /**
   * Discharges the patient, seals the active stay segment, and computes total
   * bed occupancy charges billed in ceiling-rounded whole hours per segment.
   */
  public dischargeAndComputeBill(params: {
    admissionId: string;
    dischargedAtIso: string;
    actorId: string;
    actorRole: string;
  }): { totalHoursBilled: number; totalAmountMinor: number } {
    return this.storage.transaction(() => {
      const admission = this.storage.getAdmission(params.admissionId);
      if (!admission || admission.status !== 'ACTIVE') {
        throw new BedLifecycleError(`Admission ${params.admissionId} is not active`);
      }

      this.storage.closeOpenStaySegment(admission.id, params.dischargedAtIso);
      this.storage.updateBedState(admission.bedId, 'SANITIZING', null);
      this.storage.updateAdmission(admission.id, admission.bedId, 'DISCHARGED', params.dischargedAtIso);

      const segments = this.storage.listStaySegments(admission.id);
      let totalHoursBilled = 0;
      let totalAmountMinor = 0;

      for (const seg of segments) {
        const startMs = Date.parse(seg.startedAt);
        const endMs = Date.parse(seg.endedAt ?? params.dischargedAtIso);
        const elapsedMs = Math.max(0, endMs - startMs);
        // Hospital policy charges a minimum of 1 hour per occupied ward segment.
        const billedHours = Math.max(1, Math.ceil(elapsedMs / 3_600_000));
        totalHoursBilled += billedHours;
        totalAmountMinor += billedHours * seg.hourlyRateMinor;
      }

      this.storage.logClinicalEvent({
        patientId: admission.patientId,
        actorId: params.actorId,
        actorRole: params.actorRole,
        action: 'IPD_DISCHARGE',
        resourceType: 'ADMISSION',
        resourceId: admission.id,
        details: { totalHoursBilled, totalAmountMinor },
        recordedAt: params.dischargedAtIso,
      });

      return { totalHoursBilled, totalAmountMinor };
    });
  }
}

