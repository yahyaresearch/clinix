function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function marStatusBadge(status) {
  if (status === 'ADMINISTERED') return 'badge-emerald';
  if (status === 'LATE' || status === 'HELD') return 'badge-amber';
  if (status === 'MISSED' || status === 'REFUSED') return 'badge-crimson';
  return 'badge-blue';
}

export function renderPharmacyAndMar(container, state, actions) {
  const patientsById = new Map(state.patients.map((p) => [p.id, p]));
  const patientOptionsHtml = state.patients
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.fullName)} (${escapeHtml(p.mrn)})</option>`)
    .join('');

  const uniqueDrugs = Array.from(new Set(state.batches.map((b) => b.drugCode)));
  const drugOptionsHtml = uniqueDrugs
    .map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`)
    .join('');

  const batchRowsHtml = state.batches
    .map(
      (b) => `
      <tr>
        <td><strong>${escapeHtml(b.drugCode)}</strong><br /><span class="muted-text">${escapeHtml(b.drugName)}</span></td>
        <td>${escapeHtml(b.batchNumber)}</td>
        <td>${escapeHtml(b.expiresOn)}</td>
        <td>${b.qtyOnHand}</td>
        <td>$${(b.unitPriceMinor / 100).toFixed(2)}</td>
      </tr>
    `,
    )
    .join('');

  const marRowsHtml = state.mar
    .map((m) => {
      const p = patientsById.get(m.patientId);
      const barcodeHint = m.expectedBatchNumber ? `BATCH:${m.expectedBatchNumber}` : `RX:${m.drugCode}`;
      return `
        <tr>
          <td>${escapeHtml(p ? p.fullName : m.patientId)}</td>
          <td><strong>${escapeHtml(m.drugCode)}</strong><br /><span class="muted-text">${escapeHtml(m.doseLabel)} (${escapeHtml(m.route)})</span></td>
          <td>${escapeHtml(m.scheduledAt.slice(0, 16).replace('T', ' '))}</td>
          <td><span class="badge ${marStatusBadge(m.status)}">${escapeHtml(m.status)}</span></td>
          <td>
            ${
              m.status === 'SCHEDULED'
                ? `<div class="form-actions">
                     <input class="mar-barcode-input" data-mar-id="${escapeHtml(m.id)}" type="text" value="${escapeHtml(barcodeHint)}" aria-label="Medication Barcode" />
                     <button class="btn btn-sm btn-primary" data-action="administer-mar" data-mar-id="${escapeHtml(m.id)}">Verify &amp; Give</button>
                   </div>`
                : `<span>${escapeHtml(m.nurseId ?? '-')} (${escapeHtml(m.barcodeScanned ?? 'N/A')})</span>`
            }
          </td>
        </tr>
      `;
    })
    .join('');

  const interactionHtml = state.interactionRules
    .map(
      (r) => `
      <div class="bed-meta">
        <span class="badge ${r.severity === 'CONTRAINDICATED' ? 'badge-crimson' : 'badge-amber'}">${escapeHtml(r.severity)}</span>
        <strong>${escapeHtml(r.drugA)} + ${escapeHtml(r.drugB)}</strong>: ${escapeHtml(r.clinicalNote)}
      </div>
    `,
    )
    .join('');

  container.innerHTML = `
    <div class="grid-two-col">
      <div class="panel-card">
        <div class="panel-header">
          <h2>Pharmacy Dispensing &amp; Interaction Guard</h2>
          <span class="badge badge-teal">FEFO + Allergy + Deductible</span>
        </div>
        <form id="dispense-form" class="clinical-form">
          <div class="form-row">
            <label>Patient
              <select name="patientId" id="rx-patient-select">${patientOptionsHtml}</select>
            </label>
            <label>Medication Code
              <select name="drugCode" id="rx-drug-select">${drugOptionsHtml}</select>
            </label>
          </div>
          <div class="form-row">
            <label>Quantity
              <input name="qty" type="number" min="1" max="100" value="5" required />
            </label>
            <label>Prescribing Clinician
              <input name="prescribedBy" type="text" value="dr-santos" required />
            </label>
          </div>
          <div id="rx-interaction-preview" class="bed-meta"></div>
          <button class="btn btn-primary" type="submit">Check Interactions &amp; Dispense</button>
        </form>

        <h3 class="subhead">Active Drug Interaction Rules</h3>
        <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:12px;">${interactionHtml}</div>

        <h3 class="subhead">FEFO Inventory Batches</h3>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Medication</th>
                <th>Batch</th>
                <th>Expires</th>
                <th>On Hand</th>
                <th>Unit Price</th>
              </tr>
            </thead>
            <tbody>${batchRowsHtml}</tbody>
          </table>
        </div>
      </div>

      <div class="panel-card">
        <div class="panel-header">
          <h2>Nurse e-MAR Administration Pass</h2>
          <span class="badge badge-blue">Barcode Verified</span>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Patient</th>
                <th>Order</th>
                <th>Scheduled (UTC)</th>
                <th>Status</th>
                <th>Barcode Scan / Nurse</th>
              </tr>
            </thead>
            <tbody>${marRowsHtml || '<tr><td colspan="5">No e-MAR entries scheduled.</td></tr>'}</tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  const patientSelect = container.querySelector('#rx-patient-select');
  const drugSelect = container.querySelector('#rx-drug-select');
  const previewEl = container.querySelector('#rx-interaction-preview');

  function updateAllergyPreview() {
    const p = patientsById.get(patientSelect.value);
    const drug = drugSelect.value;
    if (!p) return;
    if (p.allergies.includes(drug)) {
      previewEl.innerHTML = `<span class="badge badge-crimson">ALLERGY BLOCK</span> Patient ${escapeHtml(p.mrn)} is allergic to ${escapeHtml(drug)}.`;
    } else {
      previewEl.innerHTML = `<span class="badge badge-emerald">ALLERGY CLEAR</span> Patient allergies: ${escapeHtml(p.allergies.join(', ') || 'None')}`;
    }
  }
  patientSelect.addEventListener('change', updateAllergyPreview);
  drugSelect.addEventListener('change', updateAllergyPreview);
  updateAllergyPreview();

  const dispenseForm = container.querySelector('#dispense-form');
  dispenseForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const fd = new FormData(dispenseForm);
    actions.onDispense({
      patientId: String(fd.get('patientId')),
      drugCode: String(fd.get('drugCode')),
      qty: Number(fd.get('qty')),
      prescribedBy: String(fd.get('prescribedBy')),
    });
  });

  container.querySelectorAll('[data-action="administer-mar"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const marId = btn.dataset.marId;
      const inputEl = container.querySelector(`.mar-barcode-input[data-mar-id="${marId}"]`);
      actions.onAdministerMar({
        marId,
        medicationBarcode: inputEl ? inputEl.value : '',
      });
    });
  });
}
