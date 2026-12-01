import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startClinixPortal, type StartedClinixPortal } from '../src/bootstrap.ts';

describe('clinix HTTP REST API & portal static serving', () => {
  let portal: StartedClinixPortal;

  before(async () => {
    portal = await startClinixPortal({
      host: '127.0.0.1',
      port: 0,
      dbPath: ':memory:',
      seed: true,
    });
  });

  after(async () => {
    await portal.close();
  });

  it('serves /api/health and static portal UI files cleanly', async () => {
    const healthRes = await fetch(`${portal.url}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { status: string; counts: { beds: number; patients: number } };
    assert.equal(health.status, 'ok');
    assert.ok(health.counts.beds >= 8);
    assert.ok(health.counts.patients >= 4);

    const htmlRes = await fetch(`${portal.url}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('Clinix MedCore HMIS'));

    const cssRes = await fetch(`${portal.url}/clinical.css`);
    assert.equal(cssRes.status, 200);
    const jsRes = await fetch(`${portal.url}/app.js`);
    assert.equal(jsRes.status, 200);
  });

  it('enforces RBAC 403 denials vs 200 authorizations across clinical roles', async () => {
    // RECEPTION cannot dispense medication
    const deniedRx = await fetch(`${portal.url}/api/pharmacy/dispense`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-actor-role': 'RECEPTION',
        'x-actor-id': 'desk-1',
      },
      body: JSON.stringify({
        patientId: 'pat-demo-2',
        drugCode: 'METFORMIN',
        qty: 5,
      }),
    });
    assert.equal(deniedRx.status, 403);
    const deniedBody = (await deniedRx.json()) as { code: string; permission: string };
    assert.equal(deniedBody.code, 'RBAC_FORBIDDEN');
    assert.equal(deniedBody.permission, 'pharmacy:dispense');

    // NURSE cannot scrub insurance claims
    const deniedClaim = await fetch(`${portal.url}/api/claims/scrub`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-actor-role': 'NURSE',
        'x-actor-id': 'nurse-aria',
      },
      body: JSON.stringify({
        patientId: 'pat-demo-2',
        payerCode: 'CIGNA',
        serviceDate: '2026-11-29',
        primaryIcd10: 'E11.9',
        cptCodes: ['99213'],
        billedAmountMinor: 15000,
      }),
    });
    assert.equal(deniedClaim.status, 403);

    // BILLING CAN scrub insurance claims
    const allowedClaim = await fetch(`${portal.url}/api/claims/scrub`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-actor-role': 'BILLING',
        'x-actor-id': 'bill-morgan',
      },
      body: JSON.stringify({
        patientId: 'pat-demo-2',
        payerCode: 'CIGNA',
        serviceDate: '2026-11-29',
        primaryIcd10: 'E11.9',
        cptCodes: ['99213'],
        billedAmountMinor: 15000,
      }),
    });
    assert.equal(allowedClaim.status, 201);
    const claimJson = (await allowedClaim.json()) as { claim: { scrubStatus: string; cleanClaimScore: number } };
    assert.equal(claimJson.claim.scrubStatus, 'CLEAN');
    assert.equal(claimJson.claim.cleanClaimScore, 100);
  });

  it('executes end-to-end admission, NEWS2, transfer, sanitize, discharge, lab, pharmacy, appointment & audit APIs', async () => {
    const bedsRes = await fetch(`${portal.url}/api/beds`, {
      headers: { 'x-actor-role': 'NURSE', 'x-actor-id': 'nurse-aria' },
    });
    assert.equal(bedsRes.status, 200);

    // Admit pat-demo-3 into bed-gen-102
    const admitRes = await fetch(`${portal.url}/api/admissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-actor-role': 'PHYSICIAN', 'x-actor-id': 'dr-kapoor' },
      body: JSON.stringify({
        patientId: 'pat-demo-3',
        bedId: 'bed-gen-102',
        admittedAtIso: '2026-11-29T08:00:00Z',
      }),
    });
    assert.equal(admitRes.status, 201);
    const { admission } = (await admitRes.json()) as { admission: { id: string } };

    // Record NEWS2 vital signs as NURSE
    const vitalsRes = await fetch(`${portal.url}/api/vitals/news2`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-actor-role': 'NURSE', 'x-actor-id': 'nurse-aria' },
      body: JSON.stringify({
        patientId: 'pat-demo-3',
        admissionId: admission.id,
        respiratoryRate: 26,
        spo2Pct: 90,
        supplementalO2: true,
        systolicBp: 90,
        pulseBpm: 132,
        consciousnessAvpu: 'V',
        temperatureC: 39.2,
      }),
    });
    assert.equal(vitalsRes.status, 201);
    const vitalsData = (await vitalsRes.json()) as { assessment: { escalationTier: string; news2Score: number } };
    assert.equal(vitalsData.assessment.escalationTier, 'HIGH_EMERGENCY');
    assert.ok(vitalsData.assessment.news2Score >= 7);

    // Transfer to ICU bed-icu-302
    const transferRes = await fetch(`${portal.url}/api/admissions/${admission.id}/transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-actor-role': 'PHYSICIAN', 'x-actor-id': 'dr-santos' },
      body: JSON.stringify({
        targetBedId: 'bed-icu-302',
        transferredAtIso: '2026-11-29T09:00:00Z',
      }),
    });
    assert.equal(transferRes.status, 200);

    // Sanitize vacated bed-gen-102 as NURSE
    const sanitizeRes = await fetch(`${portal.url}/api/beds/bed-gen-102/sanitize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-actor-role': 'NURSE', 'x-actor-id': 'nurse-aria' },
      body: JSON.stringify({}),
    });
    assert.equal(sanitizeRes.status, 200);
    const sanitized = (await sanitizeRes.json()) as { bed: { status: string } };
    assert.equal(sanitized.bed.status, 'AVAILABLE');

    // Discharge from ICU
    const dischargeRes = await fetch(`${portal.url}/api/admissions/${admission.id}/discharge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-actor-role': 'PHYSICIAN', 'x-actor-id': 'dr-santos' },
      body: JSON.stringify({ dischargedAtIso: '2026-11-29T11:00:00Z' }),
    });
    assert.equal(dischargeRes.status, 200);
    const discJson = (await dischargeRes.json()) as { bill: { totalHoursBilled: number; totalAmountMinor: number } };
    assert.equal(discJson.bill.totalHoursBilled, 3);
    assert.equal(discJson.bill.totalAmountMinor, 60500);

    // Record lab as PATHOLOGIST
    const labRes = await fetch(`${portal.url}/api/labs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-actor-role': 'PATHOLOGIST', 'x-actor-id': 'path-chen' },
      body: JSON.stringify({
        patientId: 'pat-demo-2',
        analyteCode: 'POTASSIUM',
        measuredValue: 6.5,
        unit: 'mmol/L',
      }),
    });
    assert.equal(labRes.status, 201);
    const labJson = (await labRes.json()) as { observation: { flag: string } };
    assert.equal(labJson.observation.flag, 'CRITICAL_HIGH');

    // Dispense pharmacy as PHARMACIST
    const rxRes = await fetch(`${portal.url}/api/pharmacy/dispense`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-actor-role': 'PHARMACIST', 'x-actor-id': 'pharm-nair' },
      body: JSON.stringify({
        patientId: 'pat-demo-2',
        drugCode: 'LISINOPRIL',
        qty: 5,
        prescribedBy: 'dr-kapoor',
      }),
    });
    assert.equal(rxRes.status, 201);

    // Emergency appointment preemption as PHYSICIAN
    const apptRes = await fetch(`${portal.url}/api/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-actor-role': 'PHYSICIAN', 'x-actor-id': 'dr-santos' },
      body: JSON.stringify({
        patientId: 'pat-demo-1',
        clinicianId: 'dr-santos',
        startAtIso: '2026-11-30T09:00:00Z',
        endAtIso: '2026-11-30T09:20:00Z',
        priority: 'EMERGENCY',
        allowEmergencyPreemption: true,
        reason: 'Acute arrhythmia override',
      }),
    });
    assert.equal(apptRes.status, 201);
    const apptJson = (await apptRes.json()) as { displacedAppointments: unknown[] };
    assert.equal(apptJson.displacedAppointments.length, 1);

    // Audit trail inspection as ADMIN
    const auditRes = await fetch(`${portal.url}/api/audit/pat-demo-3`, {
      headers: { 'x-actor-role': 'ADMIN', 'x-actor-id': 'admin-root' },
    });
    assert.equal(auditRes.status, 200);
    const auditJson = (await auditRes.json()) as { events: { action: string }[] };
    assert.ok(auditJson.events.some((e) => e.action === 'IPD_ADMIT'));
    assert.ok(auditJson.events.some((e) => e.action === 'TRIAGE_ESCALATION_ALERT'));
    assert.ok(auditJson.events.some((e) => e.action === 'IPD_DISCHARGE'));
  });
});
