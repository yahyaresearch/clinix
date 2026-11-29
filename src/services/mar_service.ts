import { randomUUID } from 'node:crypto';
import type { ExtendedClinicalRepository } from '../repositories/extended_repo.ts';
import type { MarAdministrationRecord, MarRoute } from '../types.ts';

export class MarVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarVerificationError';
  }
}

/**
 * Electronic Medication Administration Record (e-MAR) service managing scheduled
 * inpatient medication passes, dual barcode verification, late/missed dose detection,
 * and nurse administration audit trails.
 */
export class MarService {
  private readonly repo: ExtendedClinicalRepository;

  constructor(repo: ExtendedClinicalRepository) {
    this.repo = repo;
  }

  public scheduleDose(params: {
    prescriptionId?: string | null;
    patientId: string;
    drugCode: string;
    doseLabel: string;
    route: MarRoute;
    expectedBatchNumber?: string | null;
    scheduledAtIso: string;
    actorId: string;
    actorRole: string;
    notes?: string;
  }): MarAdministrationRecord {
    const storage = this.repo.getStorage();
    return storage.transaction(() => {
      if (!storage.getPatient(params.patientId)) throw new Error(`Unknown patient ${params.patientId}`);
      const entry: MarAdministrationRecord = {
        id: randomUUID(), prescriptionId: params.prescriptionId ?? null, patientId: params.patientId,
        drugCode: params.drugCode, doseLabel: params.doseLabel, route: params.route,
        expectedBatchNumber: params.expectedBatchNumber ?? null, scheduledAt: params.scheduledAtIso,
        administeredAt: null, status: 'SCHEDULED', barcodeScanned: null, nurseId: null, notes: params.notes ?? '',
      };
      this.repo.insertMarAdministration(entry);
      storage.logClinicalEvent({
        patientId: params.patientId, actorId: params.actorId, actorRole: params.actorRole,
        action: 'MAR_DOSE_SCHEDULED', resourceType: 'MAR_ADMINISTRATION', resourceId: entry.id,
        details: { drugCode: entry.drugCode, doseLabel: entry.doseLabel, route: entry.route, scheduledAt: entry.scheduledAt },
        recordedAt: params.scheduledAtIso,
      });
      return entry;
    });
  }

  /**
   * Verifies patient wristband and drug/batch barcode before marking a scheduled
   * dose as ADMINISTERED (within window) or LATE (beyond window tolerance).
   */
  public administerDose(params: {
    marId: string;
    nurseId: string;
    actorRole?: string;
    medicationBarcode: string;
    patientBarcode?: string;
    administeredAtIso: string;
    windowToleranceMinutes?: number;
    notes?: string;
  }): MarAdministrationRecord {
    const storage = this.repo.getStorage();
    const toleranceMin = params.windowToleranceMinutes ?? 30;

    return storage.transaction(() => {
      const entry = this.repo.getMarEntry(params.marId);
      if (!entry) throw new MarVerificationError(`Unknown e-MAR entry ${params.marId}`);
      if (entry.status !== 'SCHEDULED') throw new MarVerificationError(`e-MAR entry ${entry.id} cannot be administered in status ${entry.status}`);

      const patient = storage.getPatient(entry.patientId);
      if (!patient) throw new MarVerificationError(`Unknown patient ${entry.patientId}`);

      if (params.patientBarcode) {
        const acceptedPatientCodes = new Set([patient.id, patient.mrn, `MRN:${patient.mrn}`]);
        if (!acceptedPatientCodes.has(params.patientBarcode.trim())) {
          throw new MarVerificationError(`Patient wristband mismatch: scanned "${params.patientBarcode}" != ${patient.mrn}`);
        }
      }

      const scannedMed = params.medicationBarcode.trim();
      const acceptedMedCodes = new Set<string>([entry.drugCode, `RX:${entry.drugCode}`]);
      if (entry.expectedBatchNumber) {
        acceptedMedCodes.add(entry.expectedBatchNumber);
        acceptedMedCodes.add(`BATCH:${entry.expectedBatchNumber}`);
        acceptedMedCodes.add(`RX:${entry.drugCode}:${entry.expectedBatchNumber}`);
      }

      if (!acceptedMedCodes.has(scannedMed)) {
        storage.logClinicalEvent({
          patientId: entry.patientId, actorId: params.nurseId, actorRole: params.actorRole ?? 'NURSE',
          action: 'MAR_BARCODE_MISMATCH', resourceType: 'MAR_ADMINISTRATION', resourceId: entry.id,
          details: { expectedDrug: entry.drugCode, expectedBatch: entry.expectedBatchNumber, scannedMed },
          recordedAt: params.administeredAtIso,
        });
        throw new MarVerificationError(`Medication barcode mismatch: scanned "${scannedMed}" != ${entry.drugCode}`);
      }

      const diffMinutes = (Date.parse(params.administeredAtIso) - Date.parse(entry.scheduledAt)) / 60_000;
      const finalStatus = diffMinutes > toleranceMin ? 'LATE' : 'ADMINISTERED';
      const noteText = params.notes ?? (finalStatus === 'LATE' ? `Administered ${Math.round(diffMinutes)} min late` : '');

      this.repo.updateMarEntry({
        id: entry.id, status: finalStatus, administeredAt: params.administeredAtIso,
        barcodeScanned: scannedMed, nurseId: params.nurseId, notes: noteText,
      });

      storage.logClinicalEvent({
        patientId: entry.patientId, actorId: params.nurseId, actorRole: params.actorRole ?? 'NURSE',
        action: finalStatus === 'LATE' ? 'MAR_LATE_ADMINISTRATION' : 'MAR_ADMINISTERED',
        resourceType: 'MAR_ADMINISTRATION', resourceId: entry.id,
        details: { drugCode: entry.drugCode, barcodeScanned: scannedMed, delayMinutes: Math.round(diffMinutes) },
        recordedAt: params.administeredAtIso,
      });

      return this.repo.getMarEntry(entry.id)!;
    });
  }

  public holdOrRefuseDose(params: {
    marId: string;
    status: 'HELD' | 'REFUSED';
    nurseId: string;
    actorRole?: string;
    reason: string;
    recordedAtIso: string;
  }): MarAdministrationRecord {
    const storage = this.repo.getStorage();
    return storage.transaction(() => {
      const entry = this.repo.getMarEntry(params.marId);
      if (!entry) throw new MarVerificationError(`Unknown e-MAR entry ${params.marId}`);
      if (entry.status !== 'SCHEDULED') throw new MarVerificationError(`Cannot mark ${params.status} when status is ${entry.status}`);

      this.repo.updateMarEntry({
        id: entry.id, status: params.status, administeredAt: params.recordedAtIso,
        barcodeScanned: null, nurseId: params.nurseId, notes: params.reason,
      });
      storage.logClinicalEvent({
        patientId: entry.patientId, actorId: params.nurseId, actorRole: params.actorRole ?? 'NURSE',
        action: `MAR_DOSE_${params.status}`, resourceType: 'MAR_ADMINISTRATION', resourceId: entry.id,
        details: { drugCode: entry.drugCode, reason: params.reason }, recordedAt: params.recordedAtIso,
      });
      return this.repo.getMarEntry(entry.id)!;
    });
  }

  public detectMissedAndDueDoses(params: {
    asOfIso: string;
    graceMinutes?: number;
    actorId?: string;
  }): { markedMissed: MarAdministrationRecord[]; latePending: MarAdministrationRecord[]; dueSoon: MarAdministrationRecord[] } {
    const graceMs = (params.graceMinutes ?? 60) * 60_000;
    const dueSoonWindowMs = 30 * 60_000;
    const asOfMs = Date.parse(params.asOfIso);
    const storage = this.repo.getStorage();

    return storage.transaction(() => {
      const scheduled = this.repo.listScheduledMarEntries();
      const markedMissed: MarAdministrationRecord[] = [];
      const latePending: MarAdministrationRecord[] = [];
      const dueSoon: MarAdministrationRecord[] = [];

      for (const entry of scheduled) {
        const deltaMs = asOfMs - Date.parse(entry.scheduledAt);
        if (deltaMs > graceMs) {
          this.repo.updateMarEntry({
            id: entry.id, status: 'MISSED', administeredAt: null, barcodeScanned: null,
            nurseId: params.actorId ?? 'mar-watchdog', notes: `Auto-flagged missed after ${Math.round(deltaMs / 60_000)} min overdue`,
          });
          storage.logClinicalEvent({
            patientId: entry.patientId, actorId: params.actorId ?? 'mar-watchdog', actorRole: 'NURSE',
            action: 'MAR_MISSED_DOSE_ALERT', resourceType: 'MAR_ADMINISTRATION', resourceId: entry.id,
            details: { drugCode: entry.drugCode, scheduledAt: entry.scheduledAt }, recordedAt: params.asOfIso,
          });
          const refreshed = this.repo.getMarEntry(entry.id);
          if (refreshed) markedMissed.push(refreshed);
        } else if (deltaMs > 0) {
          latePending.push(entry);
        } else if (Math.abs(deltaMs) <= dueSoonWindowMs) {
          dueSoon.push(entry);
        }
      }
      return { markedMissed, latePending, dueSoon };
    });
  }
}
