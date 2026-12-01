function tierBadgeClass(tier) {
  if (tier === 'HIGH_EMERGENCY') return 'badge-crimson';
  if (tier === 'MEDIUM') return 'badge-amber';
  if (tier === 'LOW_MEDIUM') return 'badge-blue';
  return 'badge-emerald';
}

function bedStatusBadgeClass(status) {
  if (status === 'OCCUPIED') return 'badge-blue';
  if (status === 'AVAILABLE') return 'badge-emerald';
  if (status === 'SANITIZING') return 'badge-amber';
  return 'badge-slate';
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function renderBedBoardAndTriage(container, state, actions) {
  const patientsById = new Map(state.patients.map((p) => [p.id, p]));
  const admissionsById = new Map(state.admissions.map((a) => [a.id, a]));
  const availableBeds = state.beds.filter((b) => b.status === 'AVAILABLE');

  const bedCardsHtml = state.beds
    .map((bed) => {
      const adm = bed.currentAdmissionId ? admissionsById.get(bed.currentAdmissionId) : null;
      const patient = adm ? patientsById.get(adm.patientId) : null;
      const rateMajor = (bed.hourlyRateMinor / 100).toFixed(2);

      let actionButtons = '';
      if (bed.status === 'AVAILABLE') {
        actionButtons = `<button class="btn btn-sm btn-primary" data-action="admit-bed" data-bed-id="${escapeHtml(bed.id)}">Admit Selected</button>`;
      } else if (bed.status === 'OCCUPIED' && adm) {
        const transferOpts = availableBeds
          .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.bedNumber)} (${escapeHtml(t.careTier)})</option>`)
          .join('');
        actionButtons = `
          ${
            availableBeds.length > 0
              ? `<select class="transfer-target" data-adm-id="${escapeHtml(adm.id)}" aria-label="Transfer target">${transferOpts}</select>
                 <button class="btn btn-sm btn-secondary" data-action="transfer-adm" data-adm-id="${escapeHtml(adm.id)}">Transfer</button>`
              : ''
          }
          <button class="btn btn-sm btn-danger" data-action="discharge-adm" data-adm-id="${escapeHtml(adm.id)}">Discharge</button>
        `;
      } else if (bed.status === 'SANITIZING') {
        actionButtons = `<button class="btn btn-sm btn-primary" data-action="sanitize-bed" data-bed-id="${escapeHtml(bed.id)}">Mark Sanitized</button>`;
      }

      return `
        <article class="bed-card status-${escapeHtml(bed.status)}">
          <div class="bed-card-top">
            <span class="bed-number">${escapeHtml(bed.bedNumber)}</span>
            <span class="badge ${bedStatusBadgeClass(bed.status)}">${escapeHtml(bed.status)}</span>
          </div>
          <div class="bed-meta">
            <strong>${escapeHtml(bed.wardCode)}</strong> &middot; ${escapeHtml(bed.careTier)} &middot; $${rateMajor}/hr
          </div>
          <div class="bed-meta">
            ${
              patient
                ? `<strong>Patient:</strong> ${escapeHtml(patient.fullName)} (${escapeHtml(patient.mrn)})`
                : 'Unoccupied'
            }
          </div>
          <div class="bed-actions">${actionButtons}</div>
        </article>
      `;
    })
    .join('');

  const patientOptionsHtml = state.patients
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.fullName)} (${escapeHtml(p.mrn)})</option>`)
    .join('');

  const triageRowsHtml = state.triage
    .slice(0, 8)
    .map((t) => {
      const patient = patientsById.get(t.patientId);
      return `
        <tr>
          <td>${escapeHtml(patient ? patient.fullName : t.patientId)}</td>
          <td><strong>${t.news2Score}</strong> (max ${t.maxSingleParamScore})</td>
          <td><span class="badge ${tierBadgeClass(t.escalationTier)}">${escapeHtml(t.escalationTier)}</span></td>
          <td>${escapeHtml(t.clinicalResponseNote)}</td>
        </tr>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="grid-two-col">
      <div class="panel-card">
        <div class="panel-header">
          <div>
            <h2>Ward &amp; ICU Bed Capacity Board</h2>
            <p class="muted-text">State machine: AVAILABLE &rarr; OCCUPIED &rarr; SANITIZING &rarr; AVAILABLE</p>
          </div>
          <label class="control-field">
            <span>Patient to Admit</span>
            <select id="bed-admit-patient">${patientOptionsHtml}</select>
          </label>
        </div>
        <div class="bed-grid">${bedCardsHtml}</div>
      </div>

      <div class="panel-card">
        <div class="panel-header">
          <h2>NEWS2 Deterioration Vital Scorer</h2>
          <span class="badge badge-teal">RCP NEWS2 Protocol</span>
        </div>
        <form id="news2-form" class="clinical-form">
          <label>Patient
            <select name="patientId">${patientOptionsHtml}</select>
          </label>
          <div class="form-row-three">
            <label>Resp Rate (/min)
              <input name="respiratoryRate" type="number" min="0" max="80" value="24" required />
            </label>
            <label>SpO2 (%)
              <input name="spo2Pct" type="number" min="50" max="100" value="91" required />
            </label>
            <label>Temp (&deg;C)
              <input name="temperatureC" type="number" step="0.1" min="25" max="45" value="38.5" required />
            </label>
          </div>
          <div class="form-row-three">
            <label>Systolic BP (mmHg)
              <input name="systolicBp" type="number" min="30" max="300" value="96" required />
            </label>
            <label>Pulse (bpm)
              <input name="pulseBpm" type="number" min="20" max="260" value="118" required />
            </label>
            <label>Consciousness (AVPU)
              <select name="consciousnessAvpu">
                <option value="A">A - Alert</option>
                <option value="C">C - New Confusion</option>
                <option value="V">V - Voice</option>
                <option value="P">P - Pain</option>
                <option value="U">U - Unresponsive</option>
              </select>
            </label>
          </div>
          <div class="form-row">
            <label class="checkbox-inline">
              <input name="supplementalO2" type="checkbox" checked />
              <span>Supplemental Oxygen (+2)</span>
            </label>
            <label class="checkbox-inline">
              <input name="hypercapnicScale2" type="checkbox" />
              <span>Hypercapnic SpO2 Scale 2</span>
            </label>
          </div>
          <button class="btn btn-primary" type="submit">Record Vitals &amp; Compute NEWS2</button>
        </form>

        <h3 class="subhead">Recent Triage Escalations</h3>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Patient</th>
                <th>NEWS2</th>
                <th>Tier</th>
                <th>Clinical Response</th>
              </tr>
            </thead>
            <tbody>${triageRowsHtml || '<tr><td colspan="4">No triage assessments recorded.</td></tr>'}</tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-action="admit-bed"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const patientId = container.querySelector('#bed-admit-patient').value;
      actions.onAdmit(patientId, btn.dataset.bedId);
    });
  });

  container.querySelectorAll('[data-action="transfer-adm"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const admId = btn.dataset.admId;
      const selectEl = container.querySelector(`.transfer-target[data-adm-id="${admId}"]`);
      if (selectEl) {
        actions.onTransfer(admId, selectEl.value);
      }
    });
  });

  container.querySelectorAll('[data-action="discharge-adm"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.onDischarge(btn.dataset.admId));
  });

  container.querySelectorAll('[data-action="sanitize-bed"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.onSanitize(btn.dataset.bedId));
  });

  const news2Form = container.querySelector('#news2-form');
  news2Form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const fd = new FormData(news2Form);
    actions.onRecordNews2({
      patientId: String(fd.get('patientId')),
      respiratoryRate: Number(fd.get('respiratoryRate')),
      spo2Pct: Number(fd.get('spo2Pct')),
      supplementalO2: fd.get('supplementalO2') === 'on',
      hypercapnicScale2: fd.get('hypercapnicScale2') === 'on',
      systolicBp: Number(fd.get('systolicBp')),
      pulseBpm: Number(fd.get('pulseBpm')),
      consciousnessAvpu: String(fd.get('consciousnessAvpu')),
      temperatureC: Number(fd.get('temperatureC')),
    });
  });
}
