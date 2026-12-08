import { Injectable } from '@nestjs/common';
import { PermissionAction, PermissionModule, type PermissionKey } from '@pharmaqms/shared';

const ADMIN_VIEW: PermissionKey = `${PermissionModule.ADMIN}:${PermissionAction.VIEW}`;

// PLT-2 / SPEC §5.3: reading or exporting a record type's audit trail needs the permission that
// lets you view that kind of record — the trail holds its field values. Business modules register
// their record types at start-up (like the workflow label resolvers), so the platform never depends
// on a module. Anything unregistered (users, roles, site settings, numbering, QR codes, workflow
// templates …) needs admin:view: unknown types are closed, not open.
@Injectable()
export class AuditAccessRegistry {
  private readonly permissions = new Map<string, PermissionKey>();

  register(entityType: string, permission: PermissionKey): void {
    const existing = this.permissions.get(entityType);
    if (existing && existing !== permission) {
      throw new Error(`Audit access for "${entityType}" is already registered as ${existing}.`);
    }
    this.permissions.set(entityType, permission);
  }

  requiredPermission(entityType: string): PermissionKey {
    return this.permissions.get(entityType) ?? ADMIN_VIEW;
  }
}
