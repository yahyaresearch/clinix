import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import { createClinixHttpServer, createClinixServices } from '../src/controllers/http_server.ts';

describe('clinix CRUD REST API end-to-end', () => {
  const services = createClinixServices(':memory:', false);
  const server = createClinixHttpServer(services);
  let baseUrl = '';

  const adminHeaders = {
    'Content-Type': 'application/json',
    'x-actor-role': 'ADMIN',
    'x-actor-id': 'admin-crud-test',
  };

  before(async () => {
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    services.storage.close();
  });

  it('performs full Create, Read, Update, Delete lifecycle for Patients', async () => {
    const createRes = await fetch(`${baseUrl}/api/crud/patients`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        mrn: 'MRN-CRUD-001',
        fullName: 'Aarav Mehta',
        dateOfBirth: '1988-05-14',
        biologicalSex: 'M',
        allergies: ['Penicillin'],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { patient: { id: string; fullName: string; mrn: string } };
    assert.equal(created.patient.mrn, 'MRN-CRUD-001');

    const listRes = await fetch(`${baseUrl}/api/crud/patients`, { headers: adminHeaders });
    assert.equal(listRes.status, 200);
    const listed = (await listRes.json()) as { patients: Array<{ id: string }> };
    assert.ok(listed.patients.some((p) => p.id === created.patient.id));

    const updateRes = await fetch(`${baseUrl}/api/crud/patients/${created.patient.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ fullName: 'Aarav Mehta-Updated' }),
    });
    assert.equal(updateRes.status, 200);
    const updated = (await updateRes.json()) as { patient: { fullName: string } };
    assert.equal(updated.patient.fullName, 'Aarav Mehta-Updated');

    const delRes = await fetch(`${baseUrl}/api/crud/patients/${created.patient.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.equal(delRes.status, 200);

    const getAfterDel = await fetch(`${baseUrl}/api/crud/patients/${created.patient.id}`, {
      headers: adminHeaders,
    });
    assert.equal(getAfterDel.status, 404);
  });

  it('performs full Create, Read, Update, Delete lifecycle for Beds', async () => {
    const createRes = await fetch(`${baseUrl}/api/crud/beds`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        wardCode: 'WARD-CRUD',
        bedNumber: 'C-201',
        careTier: 'HDU',
        hourlyRateMinor: 7500,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { bed: { id: string; bedNumber: string } };
    assert.equal(created.bed.bedNumber, 'C-201');

    const updateRes = await fetch(`${baseUrl}/api/crud/beds/${created.bed.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ hourlyRateMinor: 8200, status: 'MAINTENANCE' }),
    });
    assert.equal(updateRes.status, 200);
    const updated = (await updateRes.json()) as { bed: { hourlyRateMinor: number; status: string } };
    assert.equal(updated.bed.hourlyRateMinor, 8200);
    assert.equal(updated.bed.status, 'MAINTENANCE');

    const delRes = await fetch(`${baseUrl}/api/crud/beds/${created.bed.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.equal(delRes.status, 200);
  });

  it('performs full Create, Read, Update, Delete lifecycle for Departments and Clinicians', async () => {
    const deptCreate = await fetch(`${baseUrl}/api/crud/departments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        code: 'NEURO',
        name: 'Neurology',
        floorWing: '3rd Floor East',
        headClinicianName: 'Dr. Priya Nair',
        phoneExtension: '3100',
        bedCapacity: 24,
      }),
    });
    assert.equal(deptCreate.status, 201);
    const dept = ((await deptCreate.json()) as { department: { id: string; code: string } }).department;
    assert.equal(dept.code, 'NEURO');

    const clinCreate = await fetch(`${baseUrl}/api/crud/clinicians`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        employeeCode: 'EMP-901',
        fullName: 'Dr. Priya Nair',
        role: 'DOCTOR',
        specialty: 'Neurology',
        departmentId: dept.id,
        licenseNumber: 'MED-88210',
        contactEmail: 'priya.nair@clinix.local',
      }),
    });
    assert.equal(clinCreate.status, 201);
    const clinician = ((await clinCreate.json()) as { clinician: { id: string; employeeCode: string } }).clinician;
    assert.equal(clinician.employeeCode, 'EMP-901');

    const clinUpdate = await fetch(`${baseUrl}/api/crud/clinicians/${clinician.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ specialty: 'Neurocritical Care' }),
    });
    assert.equal(clinUpdate.status, 200);
    const updatedClin = ((await clinUpdate.json()) as { clinician: { specialty: string } }).clinician;
    assert.equal(updatedClin.specialty, 'Neurocritical Care');

    const clinDel = await fetch(`${baseUrl}/api/crud/clinicians/${clinician.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.equal(clinDel.status, 200);

    const deptDel = await fetch(`${baseUrl}/api/crud/departments/${dept.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.equal(deptDel.status, 200);
  });
});
