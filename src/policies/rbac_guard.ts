import type { ClinixStorage } from '../storage.ts';
import type { ActorContext, ClinicalPermission, ClinicalRole } from '../types.ts';

export const CLINICAL_ROLES: readonly ClinicalRole[] = [
  'ADMIN', 'PHYSICIAN', 'NURSE', 'PHARMACIST', 'PATHOLOGIST', 'BILLING', 'RECEPTION',
] as const;

const ALL_PERMISSIONS: readonly ClinicalPermission[] = [
  'patients:read', 'patients:write', 'beds:read', 'beds:admit', 'beds:transfer', 'beds:discharge',
  'beds:sanitize', 'vitals:read', 'vitals:record', 'labs:read', 'labs:record', 'pharmacy:read',
  'pharmacy:dispense', 'mar:read', 'mar:schedule', 'mar:administer', 'appointments:read',
  'appointments:book', 'appointments:emergency_override', 'claims:read', 'claims:scrub', 'audit:read',
] as const;

const ROLE_PERMISSION_MATRIX: Record<ClinicalRole, ReadonlySet<ClinicalPermission>> = {
  ADMIN: new Set<ClinicalPermission>(ALL_PERMISSIONS),
  PHYSICIAN: new Set<ClinicalPermission>([
    'patients:read', 'patients:write', 'beds:read', 'beds:admit', 'beds:transfer', 'beds:discharge',
    'vitals:read', 'vitals:record', 'labs:read', 'pharmacy:read', 'mar:read', 'mar:schedule',
    'appointments:read', 'appointments:book', 'appointments:emergency_override', 'claims:read', 'audit:read',
  ]),
  NURSE: new Set<ClinicalPermission>([
    'patients:read', 'beds:read', 'beds:admit', 'beds:transfer', 'beds:sanitize',
    'vitals:read', 'vitals:record', 'labs:read', 'pharmacy:read', 'mar:read', 'mar:schedule',
    'mar:administer', 'appointments:read',
  ]),
  PHARMACIST: new Set<ClinicalPermission>([
    'patients:read', 'beds:read', 'labs:read', 'pharmacy:read', 'pharmacy:dispense', 'mar:read', 'mar:schedule',
  ]),
  PATHOLOGIST: new Set<ClinicalPermission>(['patients:read', 'beds:read', 'vitals:read', 'labs:read', 'labs:record']),
  BILLING: new Set<ClinicalPermission>([
    'patients:read', 'beds:read', 'pharmacy:read', 'appointments:read', 'claims:read', 'claims:scrub', 'audit:read',
  ]),
  RECEPTION: new Set<ClinicalPermission>([
    'patients:read', 'patients:write', 'beds:read', 'beds:sanitize', 'appointments:read', 'appointments:book',
  ]),
};

export class RbacAuthorizationError extends Error {
  public readonly statusCode: number;
  public readonly role: string;
  public readonly permission: ClinicalPermission;

  constructor(message: string, role: string, permission: ClinicalPermission) {
    super(message);
    this.name = 'RbacAuthorizationError';
    this.statusCode = 403;
    this.role = role;
    this.permission = permission;
  }
}

export function isClinicalRole(value: string): value is ClinicalRole {
  return (CLINICAL_ROLES as readonly string[]).includes(value);
}

/**
 * Enforces strict clinical RBAC rules and intercepts every authorization decision
 * with a HIPAA-compliant audit record in `clinical_audit_log`.
 */
export class RbacGuard {
  private readonly storage: ClinixStorage;

  constructor(storage: ClinixStorage) {
    this.storage = storage;
  }

  public hasPermission(role: ClinicalRole, permission: ClinicalPermission): boolean {
    return ROLE_PERMISSION_MATRIX[role].has(permission);
  }

  public listRolePermissions(role: ClinicalRole): ClinicalPermission[] {
    return Array.from(ROLE_PERMISSION_MATRIX[role]);
  }

  public getPermissionMatrix(): Record<ClinicalRole, ClinicalPermission[]> {
    return {
      ADMIN: this.listRolePermissions('ADMIN'),
      PHYSICIAN: this.listRolePermissions('PHYSICIAN'),
      NURSE: this.listRolePermissions('NURSE'),
      PHARMACIST: this.listRolePermissions('PHARMACIST'),
      PATHOLOGIST: this.listRolePermissions('PATHOLOGIST'),
      BILLING: this.listRolePermissions('BILLING'),
      RECEPTION: this.listRolePermissions('RECEPTION'),
    };
  }

  /**
   * Verifies that `role` holds `permission` and records an audit event when denied
   * or when `auditPhi` is enabled for sensitive PHI reads/writes.
   */
  public authorize(params: {
    actorId: string;
    role: string;
    permission: ClinicalPermission;
    patientId?: string | null;
    resourceType: string;
    resourceId: string;
    auditPhi?: boolean;
    recordedAtIso?: string;
  }): ActorContext {
    const actorId = params.actorId.trim() || 'unknown-actor';
    const normalizedRole = params.role.trim().toUpperCase();
    const recordedAt = params.recordedAtIso ?? new Date().toISOString();

    const deny = (reason: string, message: string): never => {
      this.storage.logClinicalEvent({
        patientId: params.patientId ?? null,
        actorId,
        actorRole: normalizedRole || 'UNKNOWN',
        action: 'RBAC_DENY',
        resourceType: params.resourceType,
        resourceId: params.resourceId,
        details: { reason, requiredPermission: params.permission },
        recordedAt,
      });
      throw new RbacAuthorizationError(message, params.role, params.permission);
    };

    if (!isClinicalRole(normalizedRole)) {
      deny('UNRECOGNIZED_ROLE', `Role "${params.role}" is not a valid clinical RBAC role`);
    }
    const validRole = normalizedRole as ClinicalRole;
    if (!this.hasPermission(validRole, params.permission)) {
      deny('INSUFFICIENT_PERMISSION', `Role ${validRole} is denied permission "${params.permission}" on ${params.resourceType}`);
    }

    if (params.auditPhi) {
      this.storage.logClinicalEvent({
        patientId: params.patientId ?? null,
        actorId,
        actorRole: validRole,
        action: 'PHI_POLICY_ALLOW',
        resourceType: params.resourceType,
        resourceId: params.resourceId,
        details: { permission: params.permission },
        recordedAt,
      });
    }

    return { actorId, role: validRole };
  }
}
