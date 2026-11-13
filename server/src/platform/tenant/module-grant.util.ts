import { AuditAction, PermissionAction, type PermissionKey, type PermissionModule } from '@pharmaqms/shared';
import { Model } from 'mongoose';
import type { AuditService } from '../audit/audit.service';
import type { RoleDocument } from '../auth/schemas/role.schema';
import { ADMIN_EDIT } from './admin-continuity.util';

export interface ModuleGrantResult {
  roleId: string;
  roleName: string;
  added: PermissionKey[];
}

// PLT-1 / PLT-8 (SPEC.md §5.3): when a release adds permission modules, existing roles hold none of
// them. This one-time grant gives every action on those modules to roles that can administer roles
// (admin:edit) — nobody else changes; administrators then grant the rest deliberately on the Roles
// page. Idempotent (a role that already has every key is skipped) and audited per role, with no
// human actor (a migration, not a person) and the release reason.
export async function grantModulesToAdminRoles(
  roleModel: Model<RoleDocument>,
  auditService: Pick<AuditService, 'record'>,
  tenantId: string,
  modules: PermissionModule[],
  reason: string,
): Promise<ModuleGrantResult[]> {
  const keys = modules.flatMap((module) => Object.values(PermissionAction).map((action): PermissionKey => `${module}:${action}`));
  const roles = await roleModel.find({ tenantId, permissions: ADMIN_EDIT });
  const results: ModuleGrantResult[] = [];
  for (const role of roles) {
    const added = keys.filter((key) => !role.permissions.includes(key));
    if (added.length === 0) continue;
    const before = { name: role.name, permissions: [...role.permissions] };
    role.permissions = [...role.permissions, ...added];
    await role.save();
    await auditService.record({
      tenantId,
      actor: null,
      entityType: 'Role',
      entityId: role._id.toString(),
      action: AuditAction.UPDATE,
      before,
      after: { name: role.name, permissions: [...role.permissions] },
      reason,
    });
    results.push({ roleId: role._id.toString(), roleName: role.name, added });
  }
  return results;
}
