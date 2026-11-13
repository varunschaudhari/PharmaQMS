import { HttpStatus } from '@nestjs/common';
import { ErrorCode, PermissionAction, PermissionModule, type PermissionKey } from '@pharmaqms/shared';
import { Model, Types } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import type { RoleDocument } from '../auth/schemas/role.schema';
import type { UserDocument } from '../auth/schemas/user.schema';

export const ADMIN_EDIT: PermissionKey = `${PermissionModule.ADMIN}:${PermissionAction.EDIT}`;

// PLT-1 / PLT-8 (SPEC.md §5.3): a tenant must always keep at least one ACTIVE user who can
// administer it — otherwise nobody could ever reassign roles or reactivate users again. One rule
// for every path that can take admin rights away: editing a role's permissions (RoleAdminService)
// and deactivating a user or moving them to another role (UserAdminService).
export async function assertActiveAdminRemains(
  roleModel: Model<RoleDocument>,
  userModel: Model<UserDocument>,
  tenantId: string,
  exclude: { roleId?: Types.ObjectId | string; userId?: Types.ObjectId | string },
): Promise<void> {
  const roleFilter: Record<string, unknown> = { tenantId, permissions: ADMIN_EDIT };
  if (exclude.roleId) roleFilter._id = { $ne: exclude.roleId };
  const adminRoleIds = (await roleModel.find(roleFilter, { _id: 1 })).map((role) => role._id);

  const userFilter: Record<string, unknown> = { tenantId, isActive: true, roleId: { $in: adminRoleIds } };
  if (exclude.userId) userFilter._id = { $ne: exclude.userId };
  const remaining = adminRoleIds.length ? await userModel.countDocuments(userFilter) : 0;

  if (remaining === 0) {
    throw new AppException(
      ErrorCode.VALIDATION_ERROR,
      `At least one active user must keep the "${ADMIN_EDIT}" permission — this change would leave nobody able to administer the tenant.`,
      HttpStatus.BAD_REQUEST,
    );
  }
}
