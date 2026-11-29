import { randomUUID } from 'node:crypto';
import type { ClinixStorage } from './storage.ts';
import type { LabFlag, LabObservationRecord } from './types.ts';

function computeAgeDays(dobIso: string, asOfIso: string): number {
  const dobMs = Date.parse(`${dobIso}T00:00:00Z`);
  const obsMs = Date.parse(asOfIso);
  return Math.max(0, Math.floor((obsMs - dobMs) / 86_400_000));
}

/**
 * Evaluates lab assay readings against age- and sex-stratified reference intervals,
 * automatically flags panic/critical results, and detects sharp longitudinal deltas.
 */
export class LabEngineService {
  private readonly storage: ClinixStorage;

  constructor(storage: ClinixStorage) {
    this.storage = storage;
  }

  public recordObservation(params: {
    patientId: string;
    analyteCode: string;
    measuredValue: number;
    unit: string;
    observedAtIso: string;
    verifiedBy: string;
    deltaThresholdPct?: number;
  }): LabObservationRecord {
    return this.storage.transaction(() => {
      const patient = this.storage.getPatient(params.patientId);
      if (!patient) {
        throw new Error(`Unknown patient ${params.patientId}`);
      }

      const ageDays = computeAgeDays(patient.dateOfBirth, params.observedAtIso);
      const range = this.storage.findMatchingReferenceRange(
        params.analyteCode,
        patient.biologicalSex,
        ageDays,
      );
      if (!range) {
        throw new Error(
          `No reference range configured for ${params.analyteCode} (sex=${patient.biologicalSex}, ageDays=${ageDays})`,
        );
      }
      if (range.unit !== params.unit) {
        throw new Error(`Unit mismatch for ${params.analyteCode}: expected ${range.unit}, got ${params.unit}`);
      }

      let flag: LabFlag = 'NORMAL';
      if (range.criticalLow !== null && params.measuredValue <= range.criticalLow) {
        flag = 'CRITICAL_LOW';
      } else if (range.criticalHigh !== null && params.measuredValue >= range.criticalHigh) {
        flag = 'CRITICAL_HIGH';
      } else if (params.measuredValue < range.lowNormal) {
        flag = 'LOW';
      } else if (params.measuredValue > range.highNormal) {
        flag = 'HIGH';
      }

      // Delta check catches sample mislabeling or sudden physiological crashes between consecutive draws.
      const prev = this.storage.getLatestLabObservation(params.patientId, params.analyteCode);
      const deltaThreshold = params.deltaThresholdPct ?? 40;
      let deltaAlert = false;
      if (prev && prev.measuredValue > 0) {
        const pctChange = (Math.abs(params.measuredValue - prev.measuredValue) / prev.measuredValue) * 100;
        if (pctChange >= deltaThreshold) {
          deltaAlert = true;
        }
      }

      const obs: LabObservationRecord = {
        id: randomUUID(),
        patientId: params.patientId,
        analyteCode: params.analyteCode,
        measuredValue: params.measuredValue,
        unit: params.unit,
        flag,
        deltaAlert,
        observedAt: params.observedAtIso,
        verifiedBy: params.verifiedBy,
      };

      this.storage.insertLabObservation(obs);
      this.storage.logClinicalEvent({
        patientId: params.patientId,
        actorId: params.verifiedBy,
        actorRole: 'PATHOLOGIST',
        action: flag.startsWith('CRITICAL') ? 'LAB_CRITICAL_ALERT' : 'LAB_RESULT_RECORD',
        resourceType: 'LAB_OBSERVATION',
        resourceId: obs.id,
        details: { analyteCode: params.analyteCode, value: params.measuredValue, flag, deltaAlert },
        recordedAt: params.observedAtIso,
      });

      return obs;
    });
  }
}

