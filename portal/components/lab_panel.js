function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function labFlagBadgeClass(flag) {
  if (flag === 'CRITICAL_LOW' || flag === 'CRITICAL_HIGH') return 'badge-crimson';
  if (flag === 'LOW' || flag === 'HIGH') return 'badge-amber';
  return 'badge-emerald';
}

export function renderLabPanel(container, state, actions) {
  const patientsById = new Map(state.patients.map((p) => [p.id, p]));
  const criticalLabs = state.labs.filter(
    (l) => l.flag === 'CRITICAL_LOW' || l.flag === 'CRITICAL_HIGH' || l.deltaAlert,
  );

  const criticalHtml = criticalLabs
    .slice(0, 5)
    .map((l) => {
      const p = patientsById.get(l.patientId);
      return `
        <div class="critical-callout">
          CRITICAL LAB ALERT: ${escapeHtml(p ? p.fullName : l.patientId)} &mdash;
          ${escapeHtml(l.analyteCode)}: ${l.measuredValue} ${escapeHtml(l.unit)}
          [${escapeHtml(l.flag)}${l.deltaAlert ? ' + DELTA ALERT' : ''}]
        </div>
      `;
    })
    .join('');

  const patientOptionsHtml = state.patients
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.fullName)} (${escapeHtml(p.mrn)})</option>`)
    .join('');

  const rowsHtml = state.labs
    .map((obs) => {
      const p = patientsById.get(obs.patientId);
      return `
        <tr>
          <td>${escapeHtml(p ? p.fullName : obs.patientId)}</td>
          <td><strong>${escapeHtml(obs.analyteCode)}</strong></td>
          <td>${obs.measuredValue} ${escapeHtml(obs.unit)}</td>
          <td>
            <span class="badge ${labFlagBadgeClass(obs.flag)}">${escapeHtml(obs.flag)}</span>
            ${obs.deltaAlert ? '<span class="badge badge-crimson">DELTA</span>' : ''}
          </td>
          <td>${escapeHtml(obs.verifiedBy)}</td>
          <td>${escapeHtml(obs.observedAt.slice(0, 19).replace('T', ' '))}</td>
        </tr>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="grid-two-col">
      <div class="panel-card">
        <div class="panel-header">
          <h2>Laboratory Observations &amp; Critical Alerts</h2>
          <span class="badge badge-blue">Age / Sex Stratified</span>
        </div>
        <div class="critical-callouts">${criticalHtml}</div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Patient</th>
                <th>Analyte</th>
                <th>Result</th>
                <th>Flag / Delta</th>
                <th>Verified By</th>
                <th>Observed At</th>
              </tr>
            </thead>
            <tbody>${rowsHtml || '<tr><td colspan="6">No lab results recorded.</td></tr>'}</tbody>
          </table>
        </div>
      </div>

      <div class="panel-card">
        <div class="panel-header">
          <h2>Verify New Lab Assay</h2>
          <span class="badge badge-teal">Pathologist Sign-Off</span>
        </div>
        <form id="lab-form" class="clinical-form">
          <label>Patient
            <select name="patientId">${patientOptionsHtml}</select>
          </label>
          <div class="form-row">
            <label>Analyte Code
              <select name="analyteCode" id="lab-analyte-select">
                <option value="HGB" data-unit="g/dL">HGB (Hemoglobin)</option>
                <option value="POTASSIUM" data-unit="mmol/L">POTASSIUM</option>
                <option value="GLUCOSE" data-unit="mg/dL">GLUCOSE</option>
                <option value="TROPONIN_I" data-unit="ng/mL">TROPONIN_I</option>
              </select>
            </label>
            <label>Unit
              <input name="unit" id="lab-unit-input" type="text" value="g/dL" required />
            </label>
          </div>
          <label>Measured Value
            <input name="measuredValue" type="number" step="0.01" value="6.4" required />
          </label>
          <button class="btn btn-primary" type="submit">Record &amp; Flag Lab Result</button>
        </form>
      </div>
    </div>
  `;

  const analyteSelect = container.querySelector('#lab-analyte-select');
  const unitInput = container.querySelector('#lab-unit-input');
  analyteSelect.addEventListener('change', () => {
    const selectedOpt = analyteSelect.selectedOptions[0];
    if (selectedOpt?.dataset.unit) {
      unitInput.value = selectedOpt.dataset.unit;
    }
  });

  const labForm = container.querySelector('#lab-form');
  labForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const fd = new FormData(labForm);
    actions.onRecordLab({
      patientId: String(fd.get('patientId')),
      analyteCode: String(fd.get('analyteCode')),
      measuredValue: Number(fd.get('measuredValue')),
      unit: String(fd.get('unit')),
    });
  });
}
