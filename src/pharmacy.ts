import { randomUUID } from 'node:crypto';
import type { ClinixStorage } from './storage.ts';
import type { DispenseOutcome, DrugInteractionRule } from './types.ts';

export class ContraindicationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContraindicationError';
  }
}

/**
 * Pharmacy dispensing engine enforcing allergy blocks, contraindicated drug-pair
 * screening, FEFO unexpired batch picking, and insurance deductible/co-pay splits.
 */
export class PharmacyDispenseService {
  private readonly storage: ClinixStorage;
  private readonly interactionRules: DrugInteractionRule[];

  constructor(storage: ClinixStorage, interactionRules: DrugInteractionRule[] = []) {
    this.storage = storage;
    this.interactionRules = interactionRules;
  }

  public dispenseMedication(params: {
    patientId: string;
    drugCode: string;
    qty: number;
    prescribedBy: string;
    pharmacistId: string;
    dispensedAtIso: string;
  }): DispenseOutcome {
    if (!Number.isSafeInteger(params.qty) || params.qty <= 0) {
      throw new Error(`Dispense quantity must be a positive integer; got ${params.qty}`);
    }

    return this.storage.transaction(() => {
      const patient = this.storage.getPatient(params.patientId);
      if (!patient) {
        throw new Error(`Unknown patient ${params.patientId}`);
      }

      if (patient.allergies.includes(params.drugCode)) {
        throw new ContraindicationError(
          `Patient ${patient.mrn} has a documented allergy to ${params.drugCode}`,
        );
      }

      const activeDrugs = this.storage.listRecentPrescribedDrugs(params.patientId);
      const warnings: string[] = [];

      for (const existingDrug of activeDrugs) {
        const rule = this.interactionRules.find(
          (r) =>
            (r.drugA === params.drugCode && r.drugB === existingDrug) ||
            (r.drugB === params.drugCode && r.drugA === existingDrug),
        );
        if (!rule) {
          continue;
        }
        if (rule.severity === 'CONTRAINDICATED') {
          throw new ContraindicationError(
            `Contraindicated interaction between ${params.drugCode} and ${existingDrug}: ${rule.clinicalNote}`,
          );
        }
        warnings.push(`MODERATE interaction (${params.drugCode} + ${existingDrug}): ${rule.clinicalNote}`);
      }

      const asOfDate = params.dispensedAtIso.slice(0, 10);
      const batches = this.storage.listAvailableBatches(params.drugCode, asOfDate);
      const pickedBatch = batches.find((b) => b.qtyOnHand >= params.qty);
      if (!pickedBatch) {
        throw new Error(`No unexpired single batch with ${params.qty} units of ${params.drugCode} available`);
      }

      this.storage.decrementBatchQty(pickedBatch.id, params.qty);

      const totalChargeMinor = params.qty * pickedBatch.unitPriceMinor;
      // Apply remaining annual deductible first; remaining balance splits via co-pay bps.
      const deductibleApplied = Math.min(totalChargeMinor, patient.insuranceDeductibleRemainingMinor);
      const postDeductible = totalChargeMinor - deductibleApplied;
      const copayShare = Math.round((postDeductible * patient.insuranceCopayBps) / 10000);
      const patientShareMinor = deductibleApplied + copayShare;
      const insurerShareMinor = totalChargeMinor - patientShareMinor;

      if (deductibleApplied > 0) {
        this.storage.updatePatientDeductible(
          patient.id,
          patient.insuranceDeductibleRemainingMinor - deductibleApplied,
        );
      }

      const prescriptionId = randomUUID();
      this.storage.insertPrescription({
        id: prescriptionId,
        patientId: patient.id,
        drugCode: params.drugCode,
        batchId: pickedBatch.id,
        qtyDispensed: params.qty,
        totalChargeMinor,
        insurerShareMinor,
        patientShareMinor,
        prescribedBy: params.prescribedBy,
        dispensedAt: params.dispensedAtIso,
      });

      this.storage.logClinicalEvent({
        patientId: patient.id,
        actorId: params.pharmacistId,
        actorRole: 'PHARMACIST',
        action: 'PHARMACY_DISPENSE',
        resourceType: 'PRESCRIPTION',
        resourceId: prescriptionId,
        details: {
          drugCode: params.drugCode,
          batchNumber: pickedBatch.batchNumber,
          totalChargeMinor,
          patientShareMinor,
          insurerShareMinor,
          warnings,
        },
        recordedAt: params.dispensedAtIso,
      });

      return {
        prescriptionId,
        drugCode: params.drugCode,
        batchNumber: pickedBatch.batchNumber,
        qtyDispensed: params.qty,
        totalChargeMinor,
        insurerShareMinor,
        patientShareMinor,
        warnings,
      };
    });
  }
}

