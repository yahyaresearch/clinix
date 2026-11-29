import { createHash, randomUUID } from 'node:crypto';
import type { ExtendedClinicalRepository } from '../repositories/extended_repo.ts';
import type { ClaimScrubIssue, ClaimScrubStatus, InsuranceClaimRecord } from '../types.ts';

const ICD10_REGEX = /^[A-TV-Z][0-9][0-9A-TV-Z](\.[0-9A-TV-Z]{1,4})?$/;
const CPT_REGEX = /^\d{5}$/;

const CRITICAL_CARE_CPTS = new Set(['99291', '99292']);
const OUTPATIENT_EM_CPTS = new Set(['99202', '99203', '99204', '99205', '99212', '99213', '99214', '99215']);
const INPATIENT_EM_CPTS = new Set(['99221', '99222', '99223', '99231', '99232', '99233']);
const CRITICAL_ICD10_PREFIXES = ['I21', 'I46', 'I50', 'J80', 'J96', 'R57', 'A41', 'S06'];
const FEMALE_ONLY_PREFIXES = ['O00', 'O14', 'O24', 'O80', 'N70', 'N80'];
const MALE_ONLY_PREFIXES = ['N40', 'N41', 'C61'];

export interface ScrubClaimInput {
  patientId: string;
  admissionId?: string | null;
  payerCode: string;
  serviceDate: string;
  primaryIcd10: string;
  secondaryIcd10?: string[];
  cptCodes: string[];
  billedAmountMinor: number;
  allowedAmountMinor?: number;
  submittedBy: string;
  actorRole?: string;
  scrubbedAtIso?: string;
}

export function buildClaimFingerprint(params: {
  patientId: string;
  payerCode: string;
  serviceDate: string;
  primaryIcd10: string;
  cptCodes: string[];
}): string {
  const normalizedCpts = [...params.cptCodes].map((c) => c.trim()).sort().join(',');
  const raw = `${params.patientId}|${params.payerCode.trim().toUpperCase()}|${params.serviceDate}|${params.primaryIcd10.trim().toUpperCase()}|${normalizedCpts}`;
  return createHash('sha256').update(raw).digest('hex').slice(0, 24);
}

/**
 * Insurance Claim Pre-Submission Scrubber validating ICD-10 syntax & specificity,
 * CPT/procedure pairing and NCCI bundling conflicts, sex-diagnosis coherence,
 * duplicate claim detection, and clean-claim readiness scoring.
 */
export class ClaimsScrubberService {
  private readonly repo: ExtendedClinicalRepository;

  constructor(repo: ExtendedClinicalRepository) {
    this.repo = repo;
  }

  public scrubAndSaveClaim(input: ScrubClaimInput): InsuranceClaimRecord {
    const storage = this.repo.getStorage();
    const nowIso = input.scrubbedAtIso ?? new Date().toISOString();

    return storage.transaction(() => {
      const patient = storage.getPatient(input.patientId);
      if (!patient) throw new Error(`Unknown patient ${input.patientId}`);

      const primaryIcd = input.primaryIcd10.trim().toUpperCase();
      const secondaryIcds = (input.secondaryIcd10 ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean);
      const cpts = input.cptCodes.map((c) => c.trim()).filter(Boolean);
      const payerCode = input.payerCode.trim().toUpperCase();
      const issues: ClaimScrubIssue[] = [];
      const addIssue = (code: string, severity: ClaimScrubIssue['severity'], field: string, message: string, deductionPoints: number) =>
        issues.push({ code, severity, field, message, deductionPoints });

      if (!payerCode) addIssue('PAYER_MISSING', 'ERROR', 'payerCode', 'Payer identifier code is required.', 35);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.serviceDate)) {
        addIssue('INVALID_SERVICE_DATE', 'ERROR', 'serviceDate', `Service date "${input.serviceDate}" must be YYYY-MM-DD.`, 25);
      }

      if (!ICD10_REGEX.test(primaryIcd)) {
        addIssue('INVALID_PRIMARY_ICD10', 'ERROR', 'primaryIcd10', `Primary diagnosis "${primaryIcd}" is not valid ICD-10-CM syntax.`, 40);
      } else if (!primaryIcd.includes('.') && primaryIcd.length === 3) {
        addIssue('ICD10_UNSPECIFIED_CATEGORY', 'WARNING', 'primaryIcd10', `Primary ICD-10 "${primaryIcd}" lacks decimal specificity.`, 15);
      }

      for (const sec of secondaryIcds) {
        if (!ICD10_REGEX.test(sec)) addIssue('INVALID_SECONDARY_ICD10', 'ERROR', 'secondaryIcd10', `Secondary "${sec}" is invalid ICD-10-CM.`, 20);
        if (sec === primaryIcd) addIssue('DUPLICATE_DIAGNOSIS_CODE', 'WARNING', 'secondaryIcd10', `Secondary "${sec}" duplicates primary.`, 10);
      }

      if (patient.biologicalSex === 'M' && FEMALE_ONLY_PREFIXES.some((p) => primaryIcd.startsWith(p))) {
        addIssue('SEX_DIAGNOSIS_MISMATCH', 'ERROR', 'primaryIcd10', `ICD-10 "${primaryIcd}" is restricted to female patients.`, 45);
      }
      if (patient.biologicalSex === 'F' && MALE_ONLY_PREFIXES.some((p) => primaryIcd.startsWith(p))) {
        addIssue('SEX_DIAGNOSIS_MISMATCH', 'ERROR', 'primaryIcd10', `ICD-10 "${primaryIcd}" is restricted to male patients.`, 45);
      }

      if (cpts.length === 0) addIssue('MISSING_CPT_CODES', 'ERROR', 'cptCodes', 'At least one 5-digit CPT code is required.', 40);

      const seenCpts = new Set<string>();
      let outpatientEmCount = 0;
      let inpatientEmCount = 0;
      let hasCriticalCareCpt = false;

      for (const cpt of cpts) {
        if (!CPT_REGEX.test(cpt)) {
          addIssue('INVALID_CPT_FORMAT', 'ERROR', 'cptCodes', `Procedure "${cpt}" must be a 5-digit numeric CPT code.`, 30);
          continue;
        }
        if (seenCpts.has(cpt)) addIssue('DUPLICATE_CPT_LINE', 'WARNING', 'cptCodes', `CPT ${cpt} repeated without modifier.`, 15);
        seenCpts.add(cpt);
        if (OUTPATIENT_EM_CPTS.has(cpt)) outpatientEmCount += 1;
        if (INPATIENT_EM_CPTS.has(cpt)) inpatientEmCount += 1;
        if (CRITICAL_CARE_CPTS.has(cpt)) hasCriticalCareCpt = true;
      }

      if (outpatientEmCount > 1) addIssue('NCCI_CONFLICTING_OUTPATIENT_EM', 'ERROR', 'cptCodes', 'Multiple outpatient E/M levels on one claim.', 30);
      if (outpatientEmCount > 0 && inpatientEmCount > 0) addIssue('NCCI_OUTPATIENT_INPATIENT_EM_MIX', 'ERROR', 'cptCodes', 'Cannot mix outpatient and inpatient E/M codes.', 30);

      if (hasCriticalCareCpt) {
        const allIcds = [primaryIcd, ...secondaryIcds];
        const supportsCriticalCare = allIcds.some((code) => CRITICAL_ICD10_PREFIXES.some((prefix) => code.startsWith(prefix)));
        if (!supportsCriticalCare && !input.admissionId) {
          addIssue('CRITICAL_CARE_MEDICAL_NECESSITY', 'WARNING', 'cptCodes', 'Critical care CPT lacks acute critical ICD-10 or inpatient admission.', 20);
        }
      }

      if (input.billedAmountMinor <= 0) addIssue('ZERO_BILLED_AMOUNT', 'ERROR', 'billedAmountMinor', 'Billed amount must be > 0.', 30);

      const fingerprint = buildClaimFingerprint({ patientId: input.patientId, payerCode, serviceDate: input.serviceDate, primaryIcd10: primaryIcd, cptCodes: cpts });
      const duplicate = this.repo.findExistingClaimByFingerprint(fingerprint);
      if (duplicate) {
        addIssue('DUPLICATE_CLAIM_DETECTED', 'ERROR', 'duplicateFingerprint', `Duplicates existing claim ${duplicate.id} (${duplicate.scrubStatus}).`, 60);
      }

      const cleanClaimScore = Math.max(0, Math.min(100, 100 - issues.reduce((acc, i) => acc + i.deductionPoints, 0)));
      const hasErrors = issues.some((i) => i.severity === 'ERROR');
      const hasWarnings = issues.some((i) => i.severity === 'WARNING');
      let scrubStatus: ClaimScrubStatus = 'CLEAN';
      if (hasErrors || cleanClaimScore < 60) scrubStatus = 'REJECTED';
      else if (hasWarnings || cleanClaimScore < 85) scrubStatus = 'NEEDS_REVIEW';

      const record: InsuranceClaimRecord = {
        id: randomUUID(), patientId: input.patientId, admissionId: input.admissionId ?? null,
        payerCode, serviceDate: input.serviceDate, primaryIcd10: primaryIcd,
        secondaryIcd10: secondaryIcds, cptCodes: cpts, billedAmountMinor: input.billedAmountMinor,
        allowedAmountMinor: input.allowedAmountMinor ?? Math.round(input.billedAmountMinor * (scrubStatus === 'REJECTED' ? 0 : 0.82)),
        cleanClaimScore, scrubStatus, scrubIssues: issues, duplicateFingerprint: fingerprint,
        submittedBy: input.submittedBy, createdAt: nowIso, updatedAt: nowIso,
      };

      this.repo.insertInsuranceClaim(record);
      storage.logClinicalEvent({
        patientId: input.patientId, actorId: input.submittedBy, actorRole: input.actorRole ?? 'BILLING',
        action: scrubStatus === 'CLEAN' ? 'CLAIM_SCRUB_CLEAN' : `CLAIM_SCRUB_${scrubStatus}`,
        resourceType: 'INSURANCE_CLAIM', resourceId: record.id,
        details: { payerCode, primaryIcd10: primaryIcd, cptCodes: cpts, cleanClaimScore, scrubStatus, issueCount: issues.length },
        recordedAt: nowIso,
      });
      return record;
    });
  }
}
