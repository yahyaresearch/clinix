import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { BedLifecycleError, BedManagerService } from '../bed_manager.ts';
import { LabEngineService } from '../lab_engine.ts';
import { ContraindicationError, PharmacyDispenseService } from '../pharmacy.ts';
import { RbacAuthorizationError, RbacGuard } from '../policies/rbac_guard.ts';
import { ExtendedClinicalRepository } from '../repositories/extended_repo.ts';
import { AppointmentConflictError, AppointmentSchedulerService } from '../services/appointment_scheduler.ts';
import { ClaimsScrubberService } from '../services/claims_scrubber.ts';
import { CrudEntityService } from '../services/crud_entities.ts';
import { MarService, MarVerificationError } from '../services/mar_service.ts';
import { TriageNews2Service } from '../services/triage_news2.ts';
import { ClinixStorage } from '../storage.ts';
import type { AppointmentPriority, AvpuState, BiologicalSex, MarRoute } from '../types.ts';
import { handleCrudRoutes } from './crud_routes.ts';
import { DEFAULT_DRUG_INTERACTIONS, seedDemoHospital } from './seed_demo.ts';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export interface ClinixAppServices {
  storage: ClinixStorage;
  repo: ExtendedClinicalRepository;
  rbac: RbacGuard;
  beds: BedManagerService;
  labs: LabEngineService;
  pharmacy: PharmacyDispenseService;
  triage: TriageNews2Service;
  mar: MarService;
  scheduler: AppointmentSchedulerService;
  claims: ClaimsScrubberService;
  crud: CrudEntityService;
}

export function createClinixServices(dbPath: string = ':memory:', seed = true): ClinixAppServices {
  const rootDir = resolve(import.meta.dirname, '..', '..');
  const storage = new ClinixStorage(dbPath);
  storage.runMigration(join(rootDir, 'migrations', '001_init.sql'));
  storage.runMigration(join(rootDir, 'migrations', '002_triage_claims.sql'));
  storage.runMigration(join(rootDir, 'migrations', '003_crud_departments.sql'));

  const repo = new ExtendedClinicalRepository(storage);
  const rbac = new RbacGuard(storage);
  const beds = new BedManagerService(storage);
  const labs = new LabEngineService(storage);
  const pharmacy = new PharmacyDispenseService(storage, DEFAULT_DRUG_INTERACTIONS);
  const triage = new TriageNews2Service(repo);
  const mar = new MarService(repo);
  const scheduler = new AppointmentSchedulerService(repo);
  const claims = new ClaimsScrubberService(repo);
  const crud = new CrudEntityService(storage);

  if (seed) {
    seedDemoHospital({ storage, repo, beds, labs, pharmacy, triage, mar, scheduler, claims });
  }
  return { storage, repo, rbac, beds, labs, pharmacy, triage, mar, scheduler, claims, crud };
}

class HttpRequestError extends Error {
  public readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > 1_048_576) throw new HttpRequestError(413, 'Request body exceeds 1 MiB limit');
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpRequestError(400, 'JSON payload must be an object');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HttpRequestError) throw err;
    throw new HttpRequestError(400, 'Malformed JSON request body');
  }
}

function getActorHeaders(req: IncomingMessage): { actorId: string; role: string } {
  const rawRole = req.headers['x-actor-role'];
  const rawId = req.headers['x-actor-id'];
  return {
    role: Array.isArray(rawRole) ? rawRole[0] : (rawRole ?? ''),
    actorId: Array.isArray(rawId) ? rawId[0] : (rawId ?? 'portal-user'),
  };
}

function requireString(body: Record<string, unknown>, field: string): string {
  const v = body[field];
  if (typeof v !== 'string' || !v.trim()) throw new HttpRequestError(400, `Missing required string field "${field}"`);
  return v.trim();
}

function requireNumber(body: Record<string, unknown>, field: string): number {
  const v = body[field];
  if (typeof v !== 'number' || Number.isNaN(v)) throw new HttpRequestError(400, `Missing required numeric field "${field}"`);
  return v;
}

function servePortalStatic(portalDir: string, pathname: string, res: ServerResponse): boolean {
  const cleanRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolvedTarget = resolve(portalDir, cleanRel);
  if (!resolvedTarget.startsWith(portalDir)) {
    sendJson(res, 403, { error: 'Forbidden static path' });
    return true;
  }
  if (!existsSync(resolvedTarget) || !statSync(resolvedTarget).isFile()) return false;
  const contentType = MIME_TYPES[extname(resolvedTarget).toLowerCase()] ?? 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
  res.end(readFileSync(resolvedTarget));
  return true;
}

/**
 * Builds the `node:http` server exposing Clinix clinical REST APIs guarded by
 * `RbacGuard` and serving the responsive portal UI from `portal/`.
 */
export function createClinixHttpServer(services: ClinixAppServices, portalDir?: string): Server {
  const resolvedPortalDir = portalDir ?? resolve(import.meta.dirname, '..', '..', 'portal');

  return createServer(async (req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    try {
      if (method === 'GET' && !pathname.startsWith('/api/')) {
        if (servePortalStatic(resolvedPortalDir, pathname, res)) return;
        sendJson(res, 404, { error: `Static resource not found: ${pathname}` });
        return;
      }

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          status: 'ok',
          service: 'clinix-hmis',
          timestamp: new Date().toISOString(),
          counts: {
            patients: services.storage.listPatients().length,
            beds: services.storage.listBeds().length,
            activeAdmissions: services.storage.listAdmissions('ACTIVE').length,
          },
        });
        return;
      }

      const { actorId, role } = getActorHeaders(req);

      if (
        await handleCrudRoutes(req, res, method, pathname, actorId, role, {
          crud: services.crud,
          rbac: services.rbac,
          readJsonBody,
          sendJson,
        })
      ) {
        return;
      }

      if (method === 'GET' && pathname === '/api/dashboard') {
        const actor = services.rbac.authorize({ actorId, role, permission: 'beds:read', resourceType: 'DASHBOARD', resourceId: 'hospital-overview' });
        const patients = services.storage.listPatients();
        const vitals: Record<string, ReturnType<ExtendedClinicalRepository['listPatientVitals']>> = {};
        for (const p of patients) vitals[p.id] = services.repo.listPatientVitals(p.id, 5);

        sendJson(res, 200, {
          actor,
          rolePermissions: services.rbac.listRolePermissions(actor.role),
          patients,
          beds: services.storage.listBeds(),
          admissions: services.storage.listAdmissions(),
          labs: services.storage.listLabObservations(undefined, 80),
          batches: services.storage.listAllPharmacyBatches(),
          prescriptions: services.storage.listPrescriptions(),
          interactionRules: DEFAULT_DRUG_INTERACTIONS,
          triage: services.repo.listTriageAssessments(),
          vitals,
          mar: services.repo.listMarEntries(),
          schedules: services.repo.listDoctorSchedules(),
          appointments: services.repo.listAppointments(),
          rebookingQueue: services.repo.listRebookingQueue(),
          claims: services.rbac.hasPermission(actor.role, 'claims:read') ? services.repo.listInsuranceClaims() : [],
          auditTrail: services.rbac.hasPermission(actor.role, 'audit:read') ? services.storage.listRecentAuditEvents(60) : [],
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/patients') {
        services.rbac.authorize({ actorId, role, permission: 'patients:read', resourceType: 'PATIENT_LIST', resourceId: 'all' });
        sendJson(res, 200, { patients: services.storage.listPatients() });
        return;
      }

      if (method === 'POST' && pathname === '/api/patients') {
        const actor = services.rbac.authorize({ actorId, role, permission: 'patients:write', resourceType: 'PATIENT', resourceId: 'new', auditPhi: true });
        const body = await readJsonBody(req);
        const patient = {
          id: typeof body.id === 'string' && body.id.trim() ? body.id.trim() : `pat-${randomUUID().slice(0, 8)}`,
          mrn: requireString(body, 'mrn'),
          fullName: requireString(body, 'fullName'),
          dateOfBirth: requireString(body, 'dateOfBirth'),
          biologicalSex: requireString(body, 'biologicalSex') as BiologicalSex,
          allergies: Array.isArray(body.allergies) ? body.allergies.map(String) : [],
          insuranceDeductibleRemainingMinor: typeof body.insuranceDeductibleRemainingMinor === 'number' ? body.insuranceDeductibleRemainingMinor : 0,
          insuranceCopayBps: typeof body.insuranceCopayBps === 'number' ? body.insuranceCopayBps : 2000,
          createdAt: new Date().toISOString(),
        };
        services.storage.insertPatient(patient, actor.actorId, actor.role);
        sendJson(res, 201, { patient });
        return;
      }

      if (method === 'GET' && pathname === '/api/beds') {
        services.rbac.authorize({ actorId, role, permission: 'beds:read', resourceType: 'BED_BOARD', resourceId: 'all' });
        sendJson(res, 200, { beds: services.storage.listBeds(), admissions: services.storage.listAdmissions('ACTIVE') });
        return;
      }

      if (method === 'POST' && pathname === '/api/admissions') {
        const body = await readJsonBody(req);
        const patientId = requireString(body, 'patientId');
        const bedId = requireString(body, 'bedId');
        const actor = services.rbac.authorize({ actorId, role, permission: 'beds:admit', patientId, resourceType: 'ADMISSION', resourceId: bedId, auditPhi: true });
        const admission = services.beds.admitPatient({
          patientId,
          bedId,
          admittedAtIso: typeof body.admittedAtIso === 'string' ? body.admittedAtIso : new Date().toISOString(),
          attendingClinicianId: typeof body.attendingClinicianId === 'string' ? body.attendingClinicianId : actor.actorId,
          actorRole: actor.role,
        });
        sendJson(res, 201, { admission });
        return;
      }

      const transferMatch = /^\/api\/admissions\/([^/]+)\/transfer$/.exec(pathname);
      if (method === 'POST' && transferMatch) {
        const admissionId = decodeURIComponent(transferMatch[1]);
        const body = await readJsonBody(req);
        const targetBedId = requireString(body, 'targetBedId');
        const existingAdm = services.storage.getAdmission(admissionId);
        const actor = services.rbac.authorize({ actorId, role, permission: 'beds:transfer', patientId: existingAdm?.patientId ?? null, resourceType: 'ADMISSION', resourceId: admissionId });
        services.beds.transferBed({
          admissionId,
          targetBedId,
          transferredAtIso: typeof body.transferredAtIso === 'string' ? body.transferredAtIso : new Date().toISOString(),
          actorId: actor.actorId,
          actorRole: actor.role,
        });
        sendJson(res, 200, { admission: services.storage.getAdmission(admissionId), beds: services.storage.listBeds() });
        return;
      }

      const dischargeMatch = /^\/api\/admissions\/([^/]+)\/discharge$/.exec(pathname);
      if (method === 'POST' && dischargeMatch) {
        const admissionId = decodeURIComponent(dischargeMatch[1]);
        const body = await readJsonBody(req);
        const existingAdm = services.storage.getAdmission(admissionId);
        const actor = services.rbac.authorize({ actorId, role, permission: 'beds:discharge', patientId: existingAdm?.patientId ?? null, resourceType: 'ADMISSION', resourceId: admissionId });
        const bill = services.beds.dischargeAndComputeBill({
          admissionId,
          dischargedAtIso: typeof body.dischargedAtIso === 'string' ? body.dischargedAtIso : new Date().toISOString(),
          actorId: actor.actorId,
          actorRole: actor.role,
        });
        sendJson(res, 200, { admission: services.storage.getAdmission(admissionId), bill });
        return;
      }

      const sanitizeMatch = /^\/api\/beds\/([^/]+)\/sanitize$/.exec(pathname);
      if (method === 'POST' && sanitizeMatch) {
        const bedId = decodeURIComponent(sanitizeMatch[1]);
        const actor = services.rbac.authorize({ actorId, role, permission: 'beds:sanitize', resourceType: 'BED', resourceId: bedId });
        services.beds.markBedSanitized(bedId, actor.actorId);
        sendJson(res, 200, { bed: services.storage.getBed(bedId) });
        return;
      }

      if (method === 'POST' && pathname === '/api/vitals/news2') {
        const body = await readJsonBody(req);
        const patientId = requireString(body, 'patientId');
        const actor = services.rbac.authorize({ actorId, role, permission: 'vitals:record', patientId, resourceType: 'VITAL_SIGNS', resourceId: patientId });
        const result = services.triage.recordAndScoreVitals({
          patientId,
          admissionId: typeof body.admissionId === 'string' ? body.admissionId : null,
          respiratoryRate: requireNumber(body, 'respiratoryRate'),
          spo2Pct: requireNumber(body, 'spo2Pct'),
          supplementalO2: Boolean(body.supplementalO2),
          hypercapnicScale2: Boolean(body.hypercapnicScale2),
          systolicBp: requireNumber(body, 'systolicBp'),
          pulseBpm: requireNumber(body, 'pulseBpm'),
          consciousnessAvpu: requireString(body, 'consciousnessAvpu') as AvpuState,
          temperatureC: requireNumber(body, 'temperatureC'),
          recordedBy: actor.actorId,
          recordedAtIso: typeof body.recordedAtIso === 'string' ? body.recordedAtIso : new Date().toISOString(),
        }, actor.role);
        sendJson(res, 201, result);
        return;
      }

      const vitalsPatientMatch = /^\/api\/vitals\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && vitalsPatientMatch) {
        const patientId = decodeURIComponent(vitalsPatientMatch[1]);
        services.rbac.authorize({ actorId, role, permission: 'vitals:read', patientId, resourceType: 'VITAL_SIGNS', resourceId: patientId, auditPhi: true });
        sendJson(res, 200, { vitals: services.repo.listPatientVitals(patientId), triage: services.repo.listTriageAssessments(patientId) });
        return;
      }

      if (method === 'GET' && pathname === '/api/labs') {
        const patientId = url.searchParams.get('patientId') ?? undefined;
        services.rbac.authorize({ actorId, role, permission: 'labs:read', patientId: patientId ?? null, resourceType: 'LAB_OBSERVATION', resourceId: patientId ?? 'all' });
        sendJson(res, 200, { labs: services.storage.listLabObservations(patientId) });
        return;
      }

      if (method === 'POST' && pathname === '/api/labs') {
        const body = await readJsonBody(req);
        const patientId = requireString(body, 'patientId');
        const actor = services.rbac.authorize({ actorId, role, permission: 'labs:record', patientId, resourceType: 'LAB_OBSERVATION', resourceId: patientId });
        const observation = services.labs.recordObservation({
          patientId,
          analyteCode: requireString(body, 'analyteCode'),
          measuredValue: requireNumber(body, 'measuredValue'),
          unit: requireString(body, 'unit'),
          observedAtIso: typeof body.observedAtIso === 'string' ? body.observedAtIso : new Date().toISOString(),
          verifiedBy: actor.actorId,
          deltaThresholdPct: typeof body.deltaThresholdPct === 'number' ? body.deltaThresholdPct : undefined,
        });
        sendJson(res, 201, { observation });
        return;
      }

      if (method === 'GET' && pathname === '/api/pharmacy/batches') {
        services.rbac.authorize({ actorId, role, permission: 'pharmacy:read', resourceType: 'PHARMACY_INVENTORY', resourceId: 'batches' });
        sendJson(res, 200, { batches: services.storage.listAllPharmacyBatches(), interactionRules: DEFAULT_DRUG_INTERACTIONS });
        return;
      }

      if (method === 'POST' && pathname === '/api/pharmacy/dispense') {
        const body = await readJsonBody(req);
        const patientId = requireString(body, 'patientId');
        const actor = services.rbac.authorize({ actorId, role, permission: 'pharmacy:dispense', patientId, resourceType: 'PRESCRIPTION', resourceId: patientId });
        const outcome = services.pharmacy.dispenseMedication({
          patientId,
          drugCode: requireString(body, 'drugCode'),
          qty: requireNumber(body, 'qty'),
          prescribedBy: typeof body.prescribedBy === 'string' ? body.prescribedBy : 'dr-santos',
          pharmacistId: actor.actorId,
          dispensedAtIso: typeof body.dispensedAtIso === 'string' ? body.dispensedAtIso : new Date().toISOString(),
        });
        sendJson(res, 201, { outcome });
        return;
      }

      const marPatientMatch = /^\/api\/mar\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && marPatientMatch) {
        const patientId = decodeURIComponent(marPatientMatch[1]);
        services.rbac.authorize({ actorId, role, permission: 'mar:read', patientId, resourceType: 'MAR_ADMINISTRATION', resourceId: patientId });
        sendJson(res, 200, { entries: services.repo.listMarEntries(patientId) });
        return;
      }

      if (method === 'POST' && pathname === '/api/mar/schedule') {
        const body = await readJsonBody(req);
        const patientId = requireString(body, 'patientId');
        const actor = services.rbac.authorize({ actorId, role, permission: 'mar:schedule', patientId, resourceType: 'MAR_ADMINISTRATION', resourceId: patientId });
        const entry = services.mar.scheduleDose({
          patientId,
          prescriptionId: typeof body.prescriptionId === 'string' ? body.prescriptionId : null,
          drugCode: requireString(body, 'drugCode'),
          doseLabel: requireString(body, 'doseLabel'),
          route: requireString(body, 'route') as MarRoute,
          expectedBatchNumber: typeof body.expectedBatchNumber === 'string' ? body.expectedBatchNumber : null,
          scheduledAtIso: typeof body.scheduledAtIso === 'string' ? body.scheduledAtIso : new Date().toISOString(),
          actorId: actor.actorId,
          actorRole: actor.role,
          notes: typeof body.notes === 'string' ? body.notes : '',
        });
        sendJson(res, 201, { entry });
        return;
      }

      if (method === 'POST' && pathname === '/api/mar/administer') {
        const body = await readJsonBody(req);
        const marId = requireString(body, 'marId');
        const existingMar = services.repo.getMarEntry(marId);
        const actor = services.rbac.authorize({ actorId, role, permission: 'mar:administer', patientId: existingMar?.patientId ?? null, resourceType: 'MAR_ADMINISTRATION', resourceId: marId });
        const entry = services.mar.administerDose({
          marId,
          nurseId: actor.actorId,
          actorRole: actor.role,
          medicationBarcode: requireString(body, 'medicationBarcode'),
          patientBarcode: typeof body.patientBarcode === 'string' ? body.patientBarcode : undefined,
          administeredAtIso: typeof body.administeredAtIso === 'string' ? body.administeredAtIso : new Date().toISOString(),
          windowToleranceMinutes: typeof body.windowToleranceMinutes === 'number' ? body.windowToleranceMinutes : undefined,
          notes: typeof body.notes === 'string' ? body.notes : undefined,
        });
        sendJson(res, 200, { entry });
        return;
      }

      if (method === 'GET' && pathname === '/api/appointments') {
        services.rbac.authorize({ actorId, role, permission: 'appointments:read', resourceType: 'APPOINTMENT', resourceId: 'list' });
        const clinicianId = url.searchParams.get('clinicianId') ?? undefined;
        sendJson(res, 200, {
          appointments: services.repo.listAppointments(clinicianId),
          rebookingQueue: services.repo.listRebookingQueue(),
          schedules: services.repo.listDoctorSchedules(clinicianId),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/appointments/slots') {
        services.rbac.authorize({ actorId, role, permission: 'appointments:read', resourceType: 'APPOINTMENT_SLOTS', resourceId: 'query' });
        const clinicianId = url.searchParams.get('clinicianId') ?? 'dr-santos';
        const dateYmd = url.searchParams.get('date') ?? new Date().toISOString().slice(0, 10);
        sendJson(res, 200, { slots: services.scheduler.generateSlots(clinicianId, dateYmd) });
        return;
      }

      if (method === 'POST' && pathname === '/api/appointments') {
        const body = await readJsonBody(req);
        const patientId = requireString(body, 'patientId');
        const priority = (typeof body.priority === 'string' ? body.priority : 'ROUTINE') as AppointmentPriority;
        const allowPreempt = Boolean(body.allowEmergencyPreemption);
        const perm = priority === 'EMERGENCY' || allowPreempt ? 'appointments:emergency_override' : 'appointments:book';
        const actor = services.rbac.authorize({ actorId, role, permission: perm, patientId, resourceType: 'APPOINTMENT', resourceId: patientId });
        const result = services.scheduler.bookAppointment({
          patientId,
          clinicianId: requireString(body, 'clinicianId'),
          department: typeof body.department === 'string' ? body.department : 'CARDIOLOGY',
          startAtIso: requireString(body, 'startAtIso'),
          endAtIso: requireString(body, 'endAtIso'),
          priority,
          reason: requireString(body, 'reason'),
          actorId: actor.actorId,
          actorRole: actor.role,
          allowEmergencyPreemption: allowPreempt,
          createdAtIso: typeof body.createdAtIso === 'string' ? body.createdAtIso : undefined,
        });
        sendJson(res, 201, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/appointments/rebook') {
        const body = await readJsonBody(req);
        const actor = services.rbac.authorize({ actorId, role, permission: 'appointments:book', resourceType: 'REBOOKING_QUEUE', resourceId: 'process' });
        const rebooked = services.scheduler.processRebookingQueue({
          clinicianId: requireString(body, 'clinicianId'),
          targetDateYmd: requireString(body, 'targetDateYmd'),
          actorId: actor.actorId,
          actorRole: actor.role,
        });
        sendJson(res, 200, { rebooked, queue: services.repo.listRebookingQueue() });
        return;
      }

      if (method === 'GET' && pathname === '/api/claims') {
        services.rbac.authorize({ actorId, role, permission: 'claims:read', resourceType: 'INSURANCE_CLAIM', resourceId: 'list' });
        sendJson(res, 200, { claims: services.repo.listInsuranceClaims(url.searchParams.get('patientId') ?? undefined) });
        return;
      }

      if (method === 'POST' && pathname === '/api/claims/scrub') {
        const body = await readJsonBody(req);
        const patientId = requireString(body, 'patientId');
        const actor = services.rbac.authorize({ actorId, role, permission: 'claims:scrub', patientId, resourceType: 'INSURANCE_CLAIM', resourceId: patientId });
        const claim = services.claims.scrubAndSaveClaim({
          patientId,
          admissionId: typeof body.admissionId === 'string' ? body.admissionId : null,
          payerCode: requireString(body, 'payerCode'),
          serviceDate: requireString(body, 'serviceDate'),
          primaryIcd10: requireString(body, 'primaryIcd10'),
          secondaryIcd10: Array.isArray(body.secondaryIcd10) ? body.secondaryIcd10.map(String) : [],
          cptCodes: Array.isArray(body.cptCodes) ? body.cptCodes.map(String) : [],
          billedAmountMinor: requireNumber(body, 'billedAmountMinor'),
          submittedBy: actor.actorId,
          actorRole: actor.role,
        });
        sendJson(res, 201, { claim });
        return;
      }

      const auditMatch = /^\/api\/audit\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && auditMatch) {
        const patientId = decodeURIComponent(auditMatch[1]);
        services.rbac.authorize({
          actorId, role, permission: 'audit:read',
          patientId: patientId === 'all' ? null : patientId,
          resourceType: 'CLINICAL_AUDIT_LOG', resourceId: patientId, auditPhi: true,
        });
        const events = patientId === 'all' ? services.storage.listRecentAuditEvents(100) : services.storage.getPatientAuditTrail(patientId);
        sendJson(res, 200, { events });
        return;
      }

      sendJson(res, 404, { error: `Unknown endpoint ${method} ${pathname}` });
    } catch (err) {
      if (err instanceof RbacAuthorizationError) {
        sendJson(res, 403, { error: err.message, code: 'RBAC_FORBIDDEN', role: err.role, permission: err.permission });
        return;
      }
      if (err instanceof HttpRequestError) {
        sendJson(res, err.statusCode, { error: err.message, code: 'BAD_REQUEST' });
        return;
      }
      if (err instanceof BedLifecycleError || err instanceof ContraindicationError || err instanceof MarVerificationError || err instanceof AppointmentConflictError) {
        sendJson(res, 409, { error: err.message, code: err.name });
        return;
      }
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Internal server error', code: 'DOMAIN_ERROR' });
    }
  });
}
