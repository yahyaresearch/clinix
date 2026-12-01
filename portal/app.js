import { renderBedBoardAndTriage } from './components/bed_board.js';
import { renderCrudDirectory } from './components/crud_views.js';
import { renderLabPanel } from './components/lab_panel.js';
import { renderPharmacyAndMar } from './components/pharmacy_panel.js';

const state = {
  role: 'ADMIN',
  actorId: 'dr-santos',
  activeTab: 'beds-triage',
  patients: [],
  beds: [],
  admissions: [],
  labs: [],
  batches: [],
  interactionRules: [],
  triage: [],
  mar: [],
  appointments: [],
  rebookingQueue: [],
  claims: [],
  auditTrail: [],
};

const roleSelect = document.getElementById('role-select');
const actorInput = document.getElementById('actor-id-input');
const alertBanner = document.getElementById('alert-banner');

function showAlert(kind, message) {
  alertBanner.className = `alert-banner ${kind}`;
  alertBanner.textContent = message;
}

function escapeHtml(str) {
  return String(str ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

async function apiFetch(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    'x-actor-role': state.role,
    'x-actor-id': state.actorId,
    ...(options.headers ?? {}),
  };
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`${res.status === 403 ? `RBAC DENIED (${state.role}): ` : `Error ${res.status}: `}${data.error ?? res.statusText}`);
  }
  return data;
}

async function runPortalAction(fn) {
  try {
    await fn();
  } catch (err) {
    showAlert('error', err.message);
  }
}

function updateKpis() {
  const occupied = state.beds.filter((b) => b.status === 'OCCUPIED').length;
  document.getElementById('kpi-beds').textContent = `${occupied} / ${state.beds.length}`;
  document.getElementById('kpi-news2').textContent = String(
    state.triage.filter((t) => t.escalationTier === 'HIGH_EMERGENCY' || t.escalationTier === 'MEDIUM').length,
  );
  document.getElementById('kpi-labs').textContent = String(state.labs.filter((l) => l.flag.startsWith('CRITICAL')).length);
  document.getElementById('kpi-mar').textContent = String(state.mar.filter((m) => m.status === 'SCHEDULED').length);
  document.getElementById('kpi-claims').textContent = String(state.claims.length);
}

function populateSelectOptions() {
  const opts = state.patients.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.fullName)} (${escapeHtml(p.mrn)})</option>`).join('');
  document.getElementById('appt-patient-select').innerHTML = opts;
  document.getElementById('claim-patient-select').innerHTML = opts;
  document.getElementById('audit-patient-select').innerHTML = `<option value="all">All Recent Hospital Events</option>${opts}`;
}

function renderAppointmentsAndClaims() {
  const patientsById = new Map(state.patients.map((p) => [p.id, p]));
  document.querySelector('#appointments-table tbody').innerHTML = state.appointments
    .map((a) => {
      const p = patientsById.get(a.patientId);
      const statusBadge = a.status === 'DISPLACED' ? 'badge-crimson' : a.status === 'REBOOKED' ? 'badge-amber' : 'badge-emerald';
      const prioBadge = a.priority === 'EMERGENCY' ? 'badge-crimson' : a.priority === 'URGENT' ? 'badge-amber' : 'badge-blue';
      return `<tr>
        <td>${escapeHtml(p ? p.fullName : a.patientId)}</td>
        <td>${escapeHtml(a.clinicianId)}</td>
        <td>${escapeHtml(a.startAt.slice(0, 16).replace('T', ' '))}</td>
        <td><span class="badge ${prioBadge}">${escapeHtml(a.priority)}</span></td>
        <td><span class="badge ${statusBadge}">${escapeHtml(a.status)}</span></td>
      </tr>`;
    })
    .join('');

  document.querySelector('#claims-table tbody').innerHTML =
    state.claims
      .map((c) => {
        const p = patientsById.get(c.patientId);
        const statusBadge = c.scrubStatus === 'CLEAN' ? 'badge-emerald' : c.scrubStatus === 'NEEDS_REVIEW' ? 'badge-amber' : 'badge-crimson';
        const issues = c.scrubIssues.map((i) => i.code).join(', ') || 'No errors';
        return `<tr>
          <td>${escapeHtml(p ? p.fullName : c.patientId)}</td>
          <td><strong>${escapeHtml(c.payerCode)}</strong><br /><span class="muted-text">${escapeHtml(c.primaryIcd10)}</span></td>
          <td>${escapeHtml(c.cptCodes.join(', '))}</td>
          <td><strong>${c.cleanClaimScore}/100</strong></td>
          <td><span class="badge ${statusBadge}">${escapeHtml(c.scrubStatus)}</span><br /><span class="muted-text">${escapeHtml(issues)}</span></td>
        </tr>`;
      })
      .join('') || '<tr><td colspan="5">Switch to BILLING, PHYSICIAN, or ADMIN to inspect claims.</td></tr>';
}

function renderAuditTable() {
  document.querySelector('#audit-table tbody').innerHTML =
    state.auditTrail
      .map((ev) => `<tr>
        <td>#${ev.seq}</td>
        <td>${escapeHtml(ev.recordedAt.slice(0, 19).replace('T', ' '))}</td>
        <td><strong>${escapeHtml(ev.actorId)}</strong><br /><span class="badge badge-slate">${escapeHtml(ev.actorRole)}</span></td>
        <td><span class="badge ${ev.action.includes('DENY') || ev.action.includes('CRITICAL') ? 'badge-crimson' : 'badge-blue'}">${escapeHtml(ev.action)}</span></td>
        <td>${escapeHtml(ev.resourceType)}:${escapeHtml(ev.resourceId.slice(0, 12))}</td>
        <td><code>${escapeHtml(ev.detailsJson)}</code></td>
      </tr>`)
      .join('') || '<tr><td colspan="6">Audit trail requires ADMIN, PHYSICIAN, or BILLING role.</td></tr>';
}

function renderActiveModules() {
  updateKpis();
  populateSelectOptions();

  const actions = {
    onAdmit: (patientId, bedId) => runPortalAction(async () => {
      await apiFetch('/api/admissions', { method: 'POST', body: JSON.stringify({ patientId, bedId }) });
      showAlert('success', `Admitted patient ${patientId} to bed ${bedId}.`);
      await loadDashboard();
    }),
    onTransfer: (admissionId, targetBedId) => runPortalAction(async () => {
      await apiFetch(`/api/admissions/${encodeURIComponent(admissionId)}/transfer`, { method: 'POST', body: JSON.stringify({ targetBedId }) });
      showAlert('success', `Transferred admission ${admissionId} to ${targetBedId}. Vacated bed locked for SANITIZING.`);
      await loadDashboard();
    }),
    onDischarge: (admissionId) => runPortalAction(async () => {
      const res = await apiFetch(`/api/admissions/${encodeURIComponent(admissionId)}/discharge`, { method: 'POST', body: JSON.stringify({}) });
      showAlert('success', `Discharged patient. Billed ${res.bill.totalHoursBilled} hrs ($${(res.bill.totalAmountMinor / 100).toFixed(2)}).`);
      await loadDashboard();
    }),
    onSanitize: (bedId) => runPortalAction(async () => {
      await apiFetch(`/api/beds/${encodeURIComponent(bedId)}/sanitize`, { method: 'POST', body: JSON.stringify({}) });
      showAlert('success', `Bed ${bedId} cleared by housekeeping and marked AVAILABLE.`);
      await loadDashboard();
    }),
    onRecordNews2: (payload) => runPortalAction(async () => {
      const res = await apiFetch('/api/vitals/news2', { method: 'POST', body: JSON.stringify(payload) });
      showAlert(res.assessment.escalationTier === 'HIGH_EMERGENCY' ? 'warning' : 'success', `NEWS2 Score ${res.assessment.news2Score} (${res.assessment.escalationTier}): ${res.assessment.clinicalResponseNote}`);
      await loadDashboard();
    }),
    onRecordLab: (payload) => runPortalAction(async () => {
      const res = await apiFetch('/api/labs', { method: 'POST', body: JSON.stringify(payload) });
      showAlert(res.observation.flag.startsWith('CRITICAL') ? 'warning' : 'success', `Lab ${res.observation.analyteCode}: ${res.observation.measuredValue} ${res.observation.unit} [${res.observation.flag}]`);
      await loadDashboard();
    }),
    onDispense: (payload) => runPortalAction(async () => {
      const res = await apiFetch('/api/pharmacy/dispense', { method: 'POST', body: JSON.stringify(payload) });
      const o = res.outcome;
      showAlert(o.warnings.length > 0 ? 'warning' : 'success', `Dispensed ${o.qtyDispensed}x ${o.drugCode} (${o.batchNumber}). Patient: $${(o.patientShareMinor / 100).toFixed(2)} | Insurer: $${(o.insurerShareMinor / 100).toFixed(2)}`);
      await loadDashboard();
    }),
    onAdministerMar: (payload) => runPortalAction(async () => {
      const res = await apiFetch('/api/mar/administer', { method: 'POST', body: JSON.stringify(payload) });
      showAlert('success', `e-MAR verified & marked ${res.entry.status} (${res.entry.drugCode}).`);
      await loadDashboard();
    }),
  };

  renderBedBoardAndTriage(document.getElementById('tab-beds-triage'), state, actions);
  renderLabPanel(document.getElementById('tab-labs'), state, actions);
  renderPharmacyAndMar(document.getElementById('tab-pharmacy-mar'), state, actions);
  renderCrudDirectory({
    container: document.getElementById('tab-crud-directory'),
    state,
    apiFetch,
    runPortalAction,
    showAlert,
    refreshAll: loadDashboard,
  });
  renderAppointmentsAndClaims();
  renderAuditTable();
}

async function loadDashboard() {
  await runPortalAction(async () => {
    const [data, crudPatients, crudBeds, crudDepartments, crudClinicians] = await Promise.all([
      apiFetch('/api/dashboard'),
      apiFetch('/api/crud/patients').catch(() => ({ patients: [] })),
      apiFetch('/api/crud/beds').catch(() => ({ beds: [] })),
      apiFetch('/api/crud/departments').catch(() => ({ departments: [] })),
      apiFetch('/api/crud/clinicians').catch(() => ({ clinicians: [] })),
    ]);
    Object.assign(state, data, {
      crudPatients: crudPatients.patients ?? [],
      crudBeds: crudBeds.beds ?? [],
      crudDepartments: crudDepartments.departments ?? [],
      crudClinicians: crudClinicians.clinicians ?? [],
    });
    renderActiveModules();
  });
}

roleSelect.addEventListener('change', () => {
  state.role = roleSelect.value;
  alertBanner.className = 'alert-banner hidden';
  loadDashboard();
});

actorInput.addEventListener('change', () => {
  state.actorId = actorInput.value.trim() || 'portal-user';
});

document.getElementById('refresh-btn').addEventListener('click', () => {
  alertBanner.className = 'alert-banner hidden';
  loadDashboard();
});

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.activeTab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${btn.dataset.tab}`));
  });
});

document.getElementById('appointment-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const fd = new FormData(ev.target);
  runPortalAction(async () => {
    const res = await apiFetch('/api/appointments', {
      method: 'POST',
      body: JSON.stringify({
        patientId: String(fd.get('patientId')),
        clinicianId: String(fd.get('clinicianId')),
        startAtIso: String(fd.get('startAtIso')),
        endAtIso: String(fd.get('endAtIso')),
        priority: String(fd.get('priority')),
        allowEmergencyPreemption: fd.get('allowEmergencyPreemption') === 'on',
        reason: String(fd.get('reason')),
      }),
    });
    showAlert(res.displacedAppointments.length > 0 ? 'warning' : 'success', `Booked (${res.appointment.priority}). Displaced: ${res.displacedAppointments.length}.`);
    await loadDashboard();
  });
});

document.getElementById('rebook-queue-btn').addEventListener('click', () => runPortalAction(async () => {
  const clinicianId = document.getElementById('appt-clinician-select').value;
  const res = await apiFetch('/api/appointments/rebook', { method: 'POST', body: JSON.stringify({ clinicianId, targetDateYmd: '2026-11-30' }) });
  showAlert('success', `Processed rebooking queue: ${res.rebooked.length} displaced patient(s) rebooked.`);
  await loadDashboard();
}));

document.getElementById('claim-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const fd = new FormData(ev.target);
  const cptCodes = String(fd.get('cptCodes')).split(',').map((s) => s.trim()).filter(Boolean);
  runPortalAction(async () => {
    const res = await apiFetch('/api/claims/scrub', {
      method: 'POST',
      body: JSON.stringify({
        patientId: String(fd.get('patientId')), payerCode: String(fd.get('payerCode')),
        serviceDate: String(fd.get('serviceDate')), primaryIcd10: String(fd.get('primaryIcd10')),
        cptCodes, billedAmountMinor: Number(fd.get('billedAmountMinor')),
      }),
    });
    const c = res.claim;
    showAlert(c.scrubStatus === 'CLEAN' ? 'success' : 'warning', `Claim scrubbed: ${c.scrubStatus} (${c.cleanClaimScore}/100, issues=${c.scrubIssues.length}).`);
    await loadDashboard();
  });
});

document.getElementById('load-audit-btn').addEventListener('click', () => runPortalAction(async () => {
  const patientId = document.getElementById('audit-patient-select').value;
  const res = await apiFetch(`/api/audit/${encodeURIComponent(patientId)}`);
  state.auditTrail = res.events;
  renderAuditTable();
  showAlert('success', `Loaded ${res.events.length} HIPAA audit record(s).`);
}));

loadDashboard();
