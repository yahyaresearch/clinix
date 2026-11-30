import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RbacGuard } from '../policies/rbac_guard.ts';
import type {
  ClinicianRole,
  CrudEntityService,
} from '../services/crud_entities.ts';
import type { BedStatus, BiologicalSex, CareTier } from '../types.ts';

export interface CrudRouteContext {
  crud: CrudEntityService;
  rbac: RbacGuard;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, statusCode: number, payload: unknown) => void;
}

/**
 * Handles REST CRUD endpoints for `/api/crud/patients`, `/api/crud/beds`,
 * `/api/crud/departments`, and `/api/crud/clinicians`.
 * Returns `true` if the request was handled, `false` otherwise.
 */
export async function handleCrudRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  actorId: string,
  role: string,
  ctx: CrudRouteContext,
): Promise<boolean> {
  if (!pathname.startsWith('/api/crud/')) {
    return false;
  }

  const parts = pathname.slice('/api/crud/'.length).split('/').filter(Boolean);
  const resource = parts[0];
  const id = parts[1];

  if (!resource) {
    return false;
  }

  if (resource === 'patients') {
    return handlePatientsCrud(req, res, method, id, actorId, role, ctx);
  }
  if (resource === 'beds') {
    return handleBedsCrud(req, res, method, id, actorId, role, ctx);
  }
  if (resource === 'departments') {
    return handleDepartmentsCrud(req, res, method, id, actorId, role, ctx);
  }
  if (resource === 'clinicians') {
    return handleCliniciansCrud(req, res, method, id, actorId, role, ctx);
  }

  return false;
}

async function handlePatientsCrud(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  id: string | undefined,
  actorId: string,
  role: string,
  ctx: CrudRouteContext,
): Promise<boolean> {
  if (method === 'GET' && !id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'patients:read',
      resourceType: 'PATIENT',
      resourceId: 'crud-list',
    });
    ctx.sendJson(res, 200, { patients: ctx.crud.listPatients() });
    return true;
  }

  if (method === 'GET' && id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'patients:read',
      resourceType: 'PATIENT',
      resourceId: id,
    });
    const patient = ctx.crud.getPatient(id);
    if (!patient) {
      ctx.sendJson(res, 404, { error: `Patient ${id} not found` });
      return true;
    }
    ctx.sendJson(res, 200, { patient });
    return true;
  }

  if (method === 'POST' && !id) {
    const actor = ctx.rbac.authorize({
      actorId,
      role,
      permission: 'patients:write',
      resourceType: 'PATIENT',
      resourceId: 'crud-create',
    });
    const body = await ctx.readJsonBody(req);
    const mrn = String(body.mrn ?? '').trim();
    const fullName = String(body.fullName ?? '').trim();
    const dateOfBirth = String(body.dateOfBirth ?? '').trim();
    const biologicalSex = String(body.biologicalSex ?? 'O') as BiologicalSex;
    if (!mrn || !fullName || !dateOfBirth) {
      ctx.sendJson(res, 400, { error: 'mrn, fullName, and dateOfBirth are required' });
      return true;
    }
    const patient = ctx.crud.createPatient(
      {
        mrn,
        fullName,
        dateOfBirth,
        biologicalSex,
        allergies: Array.isArray(body.allergies) ? (body.allergies as string[]) : [],
        insuranceDeductibleRemainingMinor:
          typeof body.insuranceDeductibleRemainingMinor === 'number'
            ? body.insuranceDeductibleRemainingMinor
            : 0,
        insuranceCopayBps: typeof body.insuranceCopayBps === 'number' ? body.insuranceCopayBps : 2000,
      },
      actor.actorId,
      actor.role,
    );
    ctx.sendJson(res, 201, { patient });
    return true;
  }

  if (method === 'PUT' && id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'patients:write',
      resourceType: 'PATIENT',
      resourceId: id,
    });
    const body = await ctx.readJsonBody(req);
    const updated = ctx.crud.updatePatient(id, {
      fullName: typeof body.fullName === 'string' ? body.fullName : undefined,
      dateOfBirth: typeof body.dateOfBirth === 'string' ? body.dateOfBirth : undefined,
      biologicalSex: typeof body.biologicalSex === 'string' ? (body.biologicalSex as BiologicalSex) : undefined,
      allergies: Array.isArray(body.allergies) ? (body.allergies as string[]) : undefined,
      insuranceDeductibleRemainingMinor:
        typeof body.insuranceDeductibleRemainingMinor === 'number'
          ? body.insuranceDeductibleRemainingMinor
          : undefined,
      insuranceCopayBps: typeof body.insuranceCopayBps === 'number' ? body.insuranceCopayBps : undefined,
    });
    if (!updated) {
      ctx.sendJson(res, 404, { error: `Patient ${id} not found` });
      return true;
    }
    ctx.sendJson(res, 200, { patient: updated });
    return true;
  }

  if (method === 'DELETE' && id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'patients:write',
      resourceType: 'PATIENT',
      resourceId: id,
    });
    const deleted = ctx.crud.deletePatient(id);
    if (!deleted) {
      ctx.sendJson(res, 404, { error: `Patient ${id} not found` });
      return true;
    }
    ctx.sendJson(res, 200, { deleted: true, id });
    return true;
  }

  return false;
}

async function handleBedsCrud(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  id: string | undefined,
  actorId: string,
  role: string,
  ctx: CrudRouteContext,
): Promise<boolean> {
  if (method === 'GET' && !id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:read',
      resourceType: 'BED',
      resourceId: 'crud-list',
    });
    ctx.sendJson(res, 200, { beds: ctx.crud.listBeds() });
    return true;
  }

  if (method === 'GET' && id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:read',
      resourceType: 'BED',
      resourceId: id,
    });
    const bed = ctx.crud.getBed(id);
    if (!bed) {
      ctx.sendJson(res, 404, { error: `Bed ${id} not found` });
      return true;
    }
    ctx.sendJson(res, 200, { bed });
    return true;
  }

  if (method === 'POST' && !id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:admit',
      resourceType: 'BED',
      resourceId: 'crud-create',
    });
    const body = await ctx.readJsonBody(req);
    const wardCode = String(body.wardCode ?? '').trim();
    const bedNumber = String(body.bedNumber ?? '').trim();
    const careTier = String(body.careTier ?? 'GENERAL') as CareTier;
    const hourlyRateMinor = typeof body.hourlyRateMinor === 'number' ? body.hourlyRateMinor : 5000;
    if (!wardCode || !bedNumber) {
      ctx.sendJson(res, 400, { error: 'wardCode and bedNumber are required' });
      return true;
    }
    const bed = ctx.crud.createBed({
      wardCode,
      bedNumber,
      careTier,
      hourlyRateMinor,
      status: typeof body.status === 'string' ? (body.status as BedStatus) : 'AVAILABLE',
    });
    ctx.sendJson(res, 201, { bed });
    return true;
  }

  if (method === 'PUT' && id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:admit',
      resourceType: 'BED',
      resourceId: id,
    });
    const body = await ctx.readJsonBody(req);
    const updated = ctx.crud.updateBed(id, {
      wardCode: typeof body.wardCode === 'string' ? body.wardCode : undefined,
      bedNumber: typeof body.bedNumber === 'string' ? body.bedNumber : undefined,
      careTier: typeof body.careTier === 'string' ? (body.careTier as CareTier) : undefined,
      hourlyRateMinor: typeof body.hourlyRateMinor === 'number' ? body.hourlyRateMinor : undefined,
      status: typeof body.status === 'string' ? (body.status as BedStatus) : undefined,
    });
    if (!updated) {
      ctx.sendJson(res, 404, { error: `Bed ${id} not found` });
      return true;
    }
    ctx.sendJson(res, 200, { bed: updated });
    return true;
  }

  if (method === 'DELETE' && id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:admit',
      resourceType: 'BED',
      resourceId: id,
    });
    const deleted = ctx.crud.deleteBed(id);
    if (!deleted) {
      ctx.sendJson(res, 404, { error: `Bed ${id} not found` });
      return true;
    }
    ctx.sendJson(res, 200, { deleted: true, id });
    return true;
  }

  return false;
}

async function handleDepartmentsCrud(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  id: string | undefined,
  actorId: string,
  role: string,
  ctx: CrudRouteContext,
): Promise<boolean> {
  if (method === 'GET' && !id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:read',
      resourceType: 'DEPARTMENT',
      resourceId: 'crud-list',
    });
    ctx.sendJson(res, 200, { departments: ctx.crud.listDepartments() });
    return true;
  }

  if (method === 'GET' && id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:read',
      resourceType: 'DEPARTMENT',
      resourceId: id,
    });
    const department = ctx.crud.getDepartment(id);
    if (!department) {
      ctx.sendJson(res, 404, { error: `Department ${id} not found` });
      return true;
    }
    ctx.sendJson(res, 200, { department });
    return true;
  }

  if (method === 'POST' && !id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:admit',
      resourceType: 'DEPARTMENT',
      resourceId: 'crud-create',
    });
    const body = await ctx.readJsonBody(req);
    const code = String(body.code ?? '').trim();
    const name = String(body.name ?? '').trim();
    const floorWing = String(body.floorWing ?? '').trim();
    const headClinicianName = String(body.headClinicianName ?? '').trim();
    const phoneExtension = String(body.phoneExtension ?? '').trim();
    if (!code || !name || !floorWing) {
      ctx.sendJson(res, 400, { error: 'code, name, and floorWing are required' });
      return true;
    }
    const department = ctx.crud.createDepartment({
      code,
      name,
      floorWing,
      headClinicianName: headClinicianName || 'Unassigned',
      phoneExtension: phoneExtension || '1000',
      bedCapacity: typeof body.bedCapacity === 'number' ? body.bedCapacity : 0,
      active: typeof body.active === 'boolean' ? body.active : true,
    });
    ctx.sendJson(res, 201, { department });
    return true;
  }

  if (method === 'PUT' && id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:admit',
      resourceType: 'DEPARTMENT',
      resourceId: id,
    });
    const body = await ctx.readJsonBody(req);
    const updated = ctx.crud.updateDepartment(id, {
      code: typeof body.code === 'string' ? body.code : undefined,
      name: typeof body.name === 'string' ? body.name : undefined,
      floorWing: typeof body.floorWing === 'string' ? body.floorWing : undefined,
      headClinicianName: typeof body.headClinicianName === 'string' ? body.headClinicianName : undefined,
      phoneExtension: typeof body.phoneExtension === 'string' ? body.phoneExtension : undefined,
      bedCapacity: typeof body.bedCapacity === 'number' ? body.bedCapacity : undefined,
      active: typeof body.active === 'boolean' ? body.active : undefined,
    });
    if (!updated) {
      ctx.sendJson(res, 404, { error: `Department ${id} not found` });
      return true;
    }
    ctx.sendJson(res, 200, { department: updated });
    return true;
  }

  if (method === 'DELETE' && id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:admit',
      resourceType: 'DEPARTMENT',
      resourceId: id,
    });
    const deleted = ctx.crud.deleteDepartment(id);
    if (!deleted) {
      ctx.sendJson(res, 404, { error: `Department ${id} not found` });
      return true;
    }
    ctx.sendJson(res, 200, { deleted: true, id });
    return true;
  }

  return false;
}

async function handleCliniciansCrud(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  id: string | undefined,
  actorId: string,
  role: string,
  ctx: CrudRouteContext,
): Promise<boolean> {
  if (method === 'GET' && !id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:read',
      resourceType: 'CLINICIAN',
      resourceId: 'crud-list',
    });
    ctx.sendJson(res, 200, { clinicians: ctx.crud.listClinicians() });
    return true;
  }

  if (method === 'GET' && id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:read',
      resourceType: 'CLINICIAN',
      resourceId: id,
    });
    const clinician = ctx.crud.getClinician(id);
    if (!clinician) {
      ctx.sendJson(res, 404, { error: `Clinician ${id} not found` });
      return true;
    }
    ctx.sendJson(res, 200, { clinician });
    return true;
  }

  if (method === 'POST' && !id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:admit',
      resourceType: 'CLINICIAN',
      resourceId: 'crud-create',
    });
    const body = await ctx.readJsonBody(req);
    const employeeCode = String(body.employeeCode ?? '').trim();
    const fullName = String(body.fullName ?? '').trim();
    const clinicianRole = String(body.role ?? 'DOCTOR') as ClinicianRole;
    const specialty = String(body.specialty ?? '').trim();
    const licenseNumber = String(body.licenseNumber ?? '').trim();
    const contactEmail = String(body.contactEmail ?? '').trim();
    if (!employeeCode || !fullName || !specialty) {
      ctx.sendJson(res, 400, { error: 'employeeCode, fullName, and specialty are required' });
      return true;
    }
    const clinician = ctx.crud.createClinician({
      employeeCode,
      fullName,
      role: clinicianRole,
      specialty,
      departmentId: typeof body.departmentId === 'string' ? body.departmentId : null,
      licenseNumber: licenseNumber || 'PENDING',
      contactEmail: contactEmail || 'staff@clinix.local',
      onDuty: typeof body.onDuty === 'boolean' ? body.onDuty : true,
    });
    ctx.sendJson(res, 201, { clinician });
    return true;
  }

  if (method === 'PUT' && id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:admit',
      resourceType: 'CLINICIAN',
      resourceId: id,
    });
    const body = await ctx.readJsonBody(req);
    const updated = ctx.crud.updateClinician(id, {
      fullName: typeof body.fullName === 'string' ? body.fullName : undefined,
      role: typeof body.role === 'string' ? (body.role as ClinicianRole) : undefined,
      specialty: typeof body.specialty === 'string' ? body.specialty : undefined,
      departmentId:
        body.departmentId === null || typeof body.departmentId === 'string'
          ? (body.departmentId as string | null)
          : undefined,
      licenseNumber: typeof body.licenseNumber === 'string' ? body.licenseNumber : undefined,
      contactEmail: typeof body.contactEmail === 'string' ? body.contactEmail : undefined,
      onDuty: typeof body.onDuty === 'boolean' ? body.onDuty : undefined,
    });
    if (!updated) {
      ctx.sendJson(res, 404, { error: `Clinician ${id} not found` });
      return true;
    }
    ctx.sendJson(res, 200, { clinician: updated });
    return true;
  }

  if (method === 'DELETE' && id) {
    ctx.rbac.authorize({
      actorId,
      role,
      permission: 'beds:admit',
      resourceType: 'CLINICIAN',
      resourceId: id,
    });
    const deleted = ctx.crud.deleteClinician(id);
    if (!deleted) {
      ctx.sendJson(res, 404, { error: `Clinician ${id} not found` });
      return true;
    }
    ctx.sendJson(res, 200, { deleted: true, id });
    return true;
  }

  return false;
}
