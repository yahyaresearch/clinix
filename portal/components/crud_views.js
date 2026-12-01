const SVG_PLUS = `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>`;
const SVG_EDIT = `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`;
const SVG_TRASH = `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function renderCrudDirectory({
  container,
  state,
  apiFetch,
  runPortalAction,
  showAlert,
  refreshAll,
}) {
  if (!container) return;

  const activeEntity = state.crudEntity ?? 'patients';

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h2 class="card-title">CRUD Directory &amp; Entity Management</h2>
        <span class="badge badge-blue">Patients / Beds / Departments / Clinicians</span>
      </div>

      <div class="crud-subtabs" role="tablist">
        <button class="crud-subtab-btn ${activeEntity === 'patients' ? 'active' : ''}" data-crud-tab="patients" type="button">Patients (${(state.crudPatients ?? []).length})</button>
        <button class="crud-subtab-btn ${activeEntity === 'beds' ? 'active' : ''}" data-crud-tab="beds" type="button">Beds (${(state.crudBeds ?? []).length})</button>
        <button class="crud-subtab-btn ${activeEntity === 'departments' ? 'active' : ''}" data-crud-tab="departments" type="button">Departments (${(state.crudDepartments ?? []).length})</button>
        <button class="crud-subtab-btn ${activeEntity === 'clinicians' ? 'active' : ''}" data-crud-tab="clinicians" type="button">Clinicians (${(state.crudClinicians ?? []).length})</button>
      </div>

      <div id="crud-entity-body"></div>
    </div>
  `;

  container.querySelectorAll('[data-crud-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.crudEntity = btn.dataset.crudTab;
      renderCrudDirectory({ container, state, apiFetch, runPortalAction, showAlert, refreshAll });
    });
  });

  const bodyEl = container.querySelector('#crud-entity-body');
  if (!bodyEl) return;

  if (activeEntity === 'patients') {
    renderPatientsCrud(bodyEl, state, apiFetch, runPortalAction, showAlert, refreshAll);
  } else if (activeEntity === 'beds') {
    renderBedsCrud(bodyEl, state, apiFetch, runPortalAction, showAlert, refreshAll);
  } else if (activeEntity === 'departments') {
    renderDepartmentsCrud(bodyEl, state, apiFetch, runPortalAction, showAlert, refreshAll);
  } else {
    renderCliniciansCrud(bodyEl, state, apiFetch, runPortalAction, showAlert, refreshAll);
  }
}

function renderPatientsCrud(bodyEl, state, apiFetch, runPortalAction, showAlert, refreshAll) {
  const rows = state.crudPatients ?? [];
  bodyEl.innerHTML = `
    <form id="crud-patient-form" class="crud-form-grid">
      <input name="mrn" placeholder="MRN (e.g. MRN-9001)" required />
      <input name="fullName" placeholder="Full Name" required />
      <input name="dateOfBirth" type="date" required />
      <select name="biologicalSex">
        <option value="F">Female (F)</option>
        <option value="M">Male (M)</option>
        <option value="O">Other (O)</option>
      </select>
      <input name="allergies" placeholder="Allergies (comma separated)" />
      <button class="btn btn-primary" type="submit">${SVG_PLUS} Add Patient</button>
    </form>
    <table class="data-table">
      <thead>
        <tr>
          <th>MRN</th>
          <th>Full Name</th>
          <th>DOB</th>
          <th>Sex</th>
          <th>Allergies</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map(
            (p) => `
          <tr>
            <td><strong>${escapeHtml(p.mrn)}</strong></td>
            <td>${escapeHtml(p.fullName)}</td>
            <td>${escapeHtml(p.dateOfBirth)}</td>
            <td><span class="badge badge-blue">${escapeHtml(p.biologicalSex)}</span></td>
            <td>${escapeHtml((p.allergies ?? []).join(', ') || 'None')}</td>
            <td>
              <button class="btn btn-secondary btn-sm" data-edit-patient="${escapeHtml(p.id)}" type="button">${SVG_EDIT} Edit</button>
              <button class="btn btn-danger btn-sm" data-del-patient="${escapeHtml(p.id)}" type="button">${SVG_TRASH} Delete</button>
            </td>
          </tr>
        `,
          )
          .join('')}
      </tbody>
    </table>
  `;

  bodyEl.querySelector('#crud-patient-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const allergiesRaw = String(fd.get('allergies') ?? '').trim();
    runPortalAction(async () => {
      await apiFetch('/api/crud/patients', {
        method: 'POST',
        body: JSON.stringify({
          mrn: fd.get('mrn'),
          fullName: fd.get('fullName'),
          dateOfBirth: fd.get('dateOfBirth'),
          biologicalSex: fd.get('biologicalSex'),
          allergies: allergiesRaw ? allergiesRaw.split(',').map((s) => s.trim()).filter(Boolean) : [],
        }),
      });
      showAlert('success', 'Patient created.');
      await refreshAll();
    });
  });

  bodyEl.querySelectorAll('[data-edit-patient]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.editPatient;
      const current = rows.find((r) => r.id === id);
      if (!current) return;
      const nextName = window.prompt('Update Patient Full Name:', current.fullName);
      if (!nextName || !nextName.trim()) return;
      runPortalAction(async () => {
        await apiFetch(`/api/crud/patients/${id}`, {
          method: 'PUT',
          body: JSON.stringify({ fullName: nextName.trim() }),
        });
        showAlert('success', 'Patient updated.');
        await refreshAll();
      });
    });
  });

  bodyEl.querySelectorAll('[data-del-patient]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.delPatient;
      runPortalAction(async () => {
        await apiFetch(`/api/crud/patients/${id}`, { method: 'DELETE' });
        showAlert('success', 'Patient deleted.');
        await refreshAll();
      });
    });
  });
}

function renderBedsCrud(bodyEl, state, apiFetch, runPortalAction, showAlert, refreshAll) {
  const rows = state.crudBeds ?? [];
  bodyEl.innerHTML = `
    <form id="crud-bed-form" class="crud-form-grid">
      <input name="wardCode" placeholder="Ward Code (e.g. WARD-A)" required />
      <input name="bedNumber" placeholder="Bed Number (e.g. A-101)" required />
      <select name="careTier">
        <option value="GENERAL">GENERAL</option>
        <option value="HDU">HDU</option>
        <option value="ICU">ICU</option>
        <option value="NICU">NICU</option>
      </select>
      <input name="hourlyRateMinor" type="number" value="5000" min="100" required />
      <button class="btn btn-primary" type="submit">${SVG_PLUS} Add Bed</button>
    </form>
    <table class="data-table">
      <thead>
        <tr>
          <th>Ward</th>
          <th>Bed Number</th>
          <th>Care Tier</th>
          <th>Hourly Rate (Minor)</th>
          <th>Status</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map(
            (b) => `
          <tr>
            <td>${escapeHtml(b.wardCode)}</td>
            <td><strong>${escapeHtml(b.bedNumber)}</strong></td>
            <td><span class="badge badge-blue">${escapeHtml(b.careTier)}</span></td>
            <td>${escapeHtml(b.hourlyRateMinor)}</td>
            <td><span class="badge ${b.status === 'AVAILABLE' ? 'badge-green' : 'badge-amber'}">${escapeHtml(b.status)}</span></td>
            <td>
              <button class="btn btn-secondary btn-sm" data-edit-bed="${escapeHtml(b.id)}" type="button">${SVG_EDIT} Edit</button>
              <button class="btn btn-danger btn-sm" data-del-bed="${escapeHtml(b.id)}" type="button">${SVG_TRASH} Delete</button>
            </td>
          </tr>
        `,
          )
          .join('')}
      </tbody>
    </table>
  `;

  bodyEl.querySelector('#crud-bed-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    runPortalAction(async () => {
      await apiFetch('/api/crud/beds', {
        method: 'POST',
        body: JSON.stringify({
          wardCode: fd.get('wardCode'),
          bedNumber: fd.get('bedNumber'),
          careTier: fd.get('careTier'),
          hourlyRateMinor: Number(fd.get('hourlyRateMinor')),
        }),
      });
      showAlert('success', 'Bed created.');
      await refreshAll();
    });
  });

  bodyEl.querySelectorAll('[data-edit-bed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.editBed;
      const current = rows.find((r) => r.id === id);
      if (!current) return;
      const nextRate = window.prompt('Update Hourly Rate (Minor):', String(current.hourlyRateMinor));
      if (!nextRate || Number.isNaN(Number(nextRate))) return;
      runPortalAction(async () => {
        await apiFetch(`/api/crud/beds/${id}`, {
          method: 'PUT',
          body: JSON.stringify({ hourlyRateMinor: Number(nextRate) }),
        });
        showAlert('success', 'Bed updated.');
        await refreshAll();
      });
    });
  });

  bodyEl.querySelectorAll('[data-del-bed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.delBed;
      runPortalAction(async () => {
        await apiFetch(`/api/crud/beds/${id}`, { method: 'DELETE' });
        showAlert('success', 'Bed deleted.');
        await refreshAll();
      });
    });
  });
}

function renderDepartmentsCrud(bodyEl, state, apiFetch, runPortalAction, showAlert, refreshAll) {
  const rows = state.crudDepartments ?? [];
  bodyEl.innerHTML = `
    <form id="crud-dept-form" class="crud-form-grid">
      <input name="code" placeholder="Code (e.g. CARD)" required />
      <input name="name" placeholder="Department Name" required />
      <input name="floorWing" placeholder="Floor / Wing" required />
      <input name="headClinicianName" placeholder="Head Clinician" required />
      <input name="phoneExtension" placeholder="Ext (e.g. 4200)" required />
      <input name="bedCapacity" type="number" value="20" min="0" required />
      <button class="btn btn-primary" type="submit">${SVG_PLUS} Add Department</button>
    </form>
    <table class="data-table">
      <thead>
        <tr>
          <th>Code</th>
          <th>Name</th>
          <th>Floor / Wing</th>
          <th>Head Clinician</th>
          <th>Ext</th>
          <th>Capacity</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map(
            (d) => `
          <tr>
            <td><strong>${escapeHtml(d.code)}</strong></td>
            <td>${escapeHtml(d.name)}</td>
            <td>${escapeHtml(d.floorWing)}</td>
            <td>${escapeHtml(d.headClinicianName)}</td>
            <td>${escapeHtml(d.phoneExtension)}</td>
            <td>${escapeHtml(d.bedCapacity)}</td>
            <td>
              <button class="btn btn-secondary btn-sm" data-edit-dept="${escapeHtml(d.id)}" type="button">${SVG_EDIT} Edit</button>
              <button class="btn btn-danger btn-sm" data-del-dept="${escapeHtml(d.id)}" type="button">${SVG_TRASH} Delete</button>
            </td>
          </tr>
        `,
          )
          .join('')}
      </tbody>
    </table>
  `;

  bodyEl.querySelector('#crud-dept-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    runPortalAction(async () => {
      await apiFetch('/api/crud/departments', {
        method: 'POST',
        body: JSON.stringify({
          code: fd.get('code'),
          name: fd.get('name'),
          floorWing: fd.get('floorWing'),
          headClinicianName: fd.get('headClinicianName'),
          phoneExtension: fd.get('phoneExtension'),
          bedCapacity: Number(fd.get('bedCapacity')),
        }),
      });
      showAlert('success', 'Department created.');
      await refreshAll();
    });
  });

  bodyEl.querySelectorAll('[data-edit-dept]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.editDept;
      const current = rows.find((r) => r.id === id);
      if (!current) return;
      const nextName = window.prompt('Update Department Name:', current.name);
      if (!nextName || !nextName.trim()) return;
      runPortalAction(async () => {
        await apiFetch(`/api/crud/departments/${id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: nextName.trim() }),
        });
        showAlert('success', 'Department updated.');
        await refreshAll();
      });
    });
  });

  bodyEl.querySelectorAll('[data-del-dept]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.delDept;
      runPortalAction(async () => {
        await apiFetch(`/api/crud/departments/${id}`, { method: 'DELETE' });
        showAlert('success', 'Department deleted.');
        await refreshAll();
      });
    });
  });
}

function renderCliniciansCrud(bodyEl, state, apiFetch, runPortalAction, showAlert, refreshAll) {
  const rows = state.crudClinicians ?? [];
  bodyEl.innerHTML = `
    <form id="crud-clinician-form" class="crud-form-grid">
      <input name="employeeCode" placeholder="Employee Code (e.g. EMP-101)" required />
      <input name="fullName" placeholder="Full Name" required />
      <select name="role">
        <option value="DOCTOR">DOCTOR</option>
        <option value="NURSE">NURSE</option>
        <option value="PHARMACIST">PHARMACIST</option>
        <option value="LAB_TECH">LAB_TECH</option>
        <option value="BILLING_ADMIN">BILLING_ADMIN</option>
        <option value="HOUSEKEEPING">HOUSEKEEPING</option>
      </select>
      <input name="specialty" placeholder="Specialty (e.g. Cardiology)" required />
      <input name="licenseNumber" placeholder="License #" required />
      <input name="contactEmail" type="email" placeholder="Email" required />
      <button class="btn btn-primary" type="submit">${SVG_PLUS} Add Clinician</button>
    </form>
    <table class="data-table">
      <thead>
        <tr>
          <th>Code</th>
          <th>Full Name</th>
          <th>Role</th>
          <th>Specialty</th>
          <th>License</th>
          <th>Email</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map(
            (c) => `
          <tr>
            <td><strong>${escapeHtml(c.employeeCode)}</strong></td>
            <td>${escapeHtml(c.fullName)}</td>
            <td><span class="badge badge-green">${escapeHtml(c.role)}</span></td>
            <td>${escapeHtml(c.specialty)}</td>
            <td>${escapeHtml(c.licenseNumber)}</td>
            <td>${escapeHtml(c.contactEmail)}</td>
            <td>
              <button class="btn btn-secondary btn-sm" data-edit-clinician="${escapeHtml(c.id)}" type="button">${SVG_EDIT} Edit</button>
              <button class="btn btn-danger btn-sm" data-del-clinician="${escapeHtml(c.id)}" type="button">${SVG_TRASH} Delete</button>
            </td>
          </tr>
        `,
          )
          .join('')}
      </tbody>
    </table>
  `;

  bodyEl.querySelector('#crud-clinician-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    runPortalAction(async () => {
      await apiFetch('/api/crud/clinicians', {
        method: 'POST',
        body: JSON.stringify({
          employeeCode: fd.get('employeeCode'),
          fullName: fd.get('fullName'),
          role: fd.get('role'),
          specialty: fd.get('specialty'),
          licenseNumber: fd.get('licenseNumber'),
          contactEmail: fd.get('contactEmail'),
        }),
      });
      showAlert('success', 'Clinician created.');
      await refreshAll();
    });
  });

  bodyEl.querySelectorAll('[data-edit-clinician]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.editClinician;
      const current = rows.find((r) => r.id === id);
      if (!current) return;
      const nextSpecialty = window.prompt('Update Specialty:', current.specialty);
      if (!nextSpecialty || !nextSpecialty.trim()) return;
      runPortalAction(async () => {
        await apiFetch(`/api/crud/clinicians/${id}`, {
          method: 'PUT',
          body: JSON.stringify({ specialty: nextSpecialty.trim() }),
        });
        showAlert('success', 'Clinician updated.');
        await refreshAll();
      });
    });
  });

  bodyEl.querySelectorAll('[data-del-clinician]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.delClinician;
      runPortalAction(async () => {
        await apiFetch(`/api/crud/clinicians/${id}`, { method: 'DELETE' });
        showAlert('success', 'Clinician deleted.');
        await refreshAll();
      });
    });
  });
}
