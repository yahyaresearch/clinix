import { randomUUID } from 'node:crypto';
import type { ExtendedClinicalRepository } from '../repositories/extended_repo.ts';
import type {
  AvpuState,
  News2EscalationTier,
  News2ParameterBreakdown,
  TriageAssessmentRecord,
  VitalSignsInput,
  VitalSignsRecord,
} from '../types.ts';

function scoreRespiratoryRate(rr: number): number {
  if (rr <= 8 || rr >= 25) return 3;
  if (rr >= 21) return 2;
  if (rr >= 9 && rr <= 11) return 1;
  return 0;
}

function scoreSpo2(spo2: number, supplementalO2: boolean, hypercapnicScale2: boolean): number {
  if (!hypercapnicScale2) {
    if (spo2 <= 91) return 3;
    if (spo2 <= 93) return 2;
    if (spo2 <= 95) return 1;
    return 0;
  }
  if (spo2 <= 83) return 3;
  if (spo2 <= 85) return 2;
  if (spo2 <= 87) return 1;
  if (spo2 <= 92 || !supplementalO2) return 0;
  if (spo2 <= 94) return 1;
  if (spo2 <= 96) return 2;
  return 3;
}

function scoreSystolicBp(sbp: number): number {
  if (sbp <= 90 || sbp >= 220) return 3;
  if (sbp <= 100) return 2;
  if (sbp <= 110) return 1;
  return 0;
}

function scorePulse(pulse: number): number {
  if (pulse <= 40 || pulse >= 131) return 3;
  if (pulse >= 111) return 2;
  if ((pulse >= 41 && pulse <= 50) || (pulse >= 91 && pulse <= 110)) return 1;
  return 0;
}

function scoreTemperature(tempC: number): number {
  if (tempC <= 35.0) return 3;
  if (tempC >= 39.1) return 2;
  if (tempC <= 36.0 || tempC >= 38.1) return 1;
  return 0;
}

export function computeNews2Score(input: {
  respiratoryRate: number;
  spo2Pct: number;
  supplementalO2: boolean;
  hypercapnicScale2?: boolean;
  systolicBp: number;
  pulseBpm: number;
  consciousnessAvpu: AvpuState;
  temperatureC: number;
}): {
  news2Score: number;
  maxSingleParamScore: number;
  escalationTier: News2EscalationTier;
  clinicalResponseNote: string;
  breakdown: News2ParameterBreakdown;
} {
  const breakdown: News2ParameterBreakdown = {
    respiratoryRate: scoreRespiratoryRate(input.respiratoryRate),
    spo2: scoreSpo2(input.spo2Pct, input.supplementalO2, Boolean(input.hypercapnicScale2)),
    supplementalO2: input.supplementalO2 ? 2 : 0,
    systolicBp: scoreSystolicBp(input.systolicBp),
    pulse: scorePulse(input.pulseBpm),
    consciousness: input.consciousnessAvpu === 'A' ? 0 : 3,
    temperature: scoreTemperature(input.temperatureC),
  };

  const news2Score = Object.values(breakdown).reduce((acc, s) => acc + s, 0);
  const maxSingleParamScore = Math.max(
    breakdown.respiratoryRate, breakdown.spo2, breakdown.systolicBp,
    breakdown.pulse, breakdown.consciousness, breakdown.temperature,
  );

  let escalationTier: News2EscalationTier = 'LOW';
  let clinicalResponseNote = 'Routine ward monitoring every 4-6 hours by registered nurse.';
  if (news2Score >= 7) {
    escalationTier = 'HIGH_EMERGENCY';
    clinicalResponseNote = 'EMERGENCY response: immediate critical care assessment and continuous monitoring; consider ICU transfer.';
  } else if (news2Score >= 5) {
    escalationTier = 'MEDIUM';
    clinicalResponseNote = 'Urgent ward clinician review within 30 minutes; hourly vital observations.';
  } else if (maxSingleParamScore === 3) {
    escalationTier = 'LOW_MEDIUM';
    clinicalResponseNote = 'Single-parameter red score (3): urgent RN assessment and inform ward doctor within 1 hour.';
  }

  return { news2Score, maxSingleParamScore, escalationTier, clinicalResponseNote, breakdown };
}

/**
 * Evaluates physiological vitals using the Royal College of Physicians NEWS2 protocol,
 * persists vitals + triage assessment, and records escalation events in PHI audit log.
 */
export class TriageNews2Service {
  private readonly repo: ExtendedClinicalRepository;

  constructor(repo: ExtendedClinicalRepository) {
    this.repo = repo;
  }

  public recordAndScoreVitals(
    input: VitalSignsInput,
    actorRole: string = 'NURSE',
  ): { vitals: VitalSignsRecord; assessment: TriageAssessmentRecord } {
    const storage = this.repo.getStorage();
    return storage.transaction(() => {
      if (!storage.getPatient(input.patientId)) {
        throw new Error(`Unknown patient ${input.patientId}`);
      }

      const vitals: VitalSignsRecord = {
        id: randomUUID(), patientId: input.patientId, admissionId: input.admissionId ?? null,
        respiratoryRate: Math.round(input.respiratoryRate), spo2Pct: Math.round(input.spo2Pct),
        supplementalO2: input.supplementalO2, hypercapnicScale2: Boolean(input.hypercapnicScale2),
        systolicBp: Math.round(input.systolicBp), pulseBpm: Math.round(input.pulseBpm),
        consciousnessAvpu: input.consciousnessAvpu, temperatureC: Number(input.temperatureC.toFixed(1)),
        recordedBy: input.recordedBy, recordedAt: input.recordedAtIso,
      };

      const scored = computeNews2Score(vitals);
      const assessment: TriageAssessmentRecord = {
        id: randomUUID(), patientId: input.patientId, vitalSignsId: vitals.id,
        news2Score: scored.news2Score, maxSingleParamScore: scored.maxSingleParamScore,
        escalationTier: scored.escalationTier, clinicalResponseNote: scored.clinicalResponseNote,
        assessedBy: input.recordedBy, assessedAt: input.recordedAtIso, breakdown: scored.breakdown,
      };

      this.repo.insertVitalSigns(vitals);
      this.repo.insertTriageAssessment(assessment);
      storage.logClinicalEvent({
        patientId: input.patientId, actorId: input.recordedBy, actorRole,
        action: scored.escalationTier === 'HIGH_EMERGENCY' || scored.escalationTier === 'MEDIUM'
          ? 'TRIAGE_ESCALATION_ALERT' : 'TRIAGE_NEWS2_RECORDED',
        resourceType: 'TRIAGE_ASSESSMENT', resourceId: assessment.id,
        details: { vitalSignsId: vitals.id, news2Score: scored.news2Score, escalationTier: scored.escalationTier },
        recordedAt: input.recordedAtIso,
      });

      return { vitals, assessment };
    });
  }
}
