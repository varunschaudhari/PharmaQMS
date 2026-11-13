import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  ErrorCode,
  PermissionAction,
  PermissionModule,
  type CreateRoleRequest,
  type PermissionKey,
  type RoleData,
  type UpdateRoleRequest,
} from '@pharmaqms/shared';
import { Model, Types } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import { Role, RoleDocument } from '../auth/schemas/role.schema';
import { User, UserDocument } from '../auth/schemas/user.schema';

const MONGO_DUPLICATE_KEY = 11000;
const ADMIN_EDIT: PermissionKey = `${PermissionModule.ADMIN}:${PermissionAction.EDIT}`;

// PLT-1 / PLT-8 (SPEC.md §5.3): "Role-based access control with per-module permissions … Roles are
// tenant-configurable from a permission matrix." Roles are never deleted (Iron Rule 3 — users and
// audit events reference them). A permission change reaches a user's session at their next token
// refresh (at most the tenant's access-token lifetime, default 15 minutes).
@Injectable()
export class RoleAdminService {
  constructor(
    @InjectModel(Role.name) private readonly roleModel: Model<RoleDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
  ) {}

  async list(tenantId: string): Promise<RoleData[]> {
    const [roles, counts] = await Promise.all([
      this.roleModel.find({ tenantId }).sort({ name: 1 }),
      this.userModel.aggregate<{ _id: Types.ObjectId; count: number }>([
        { $match: { tenantId: new Types.ObjectId(tenantId) } },
        { $group: { _id: '$roleId', count: { $sum: 1 } } },
      ]),
    ]);
    const countByRole = new Map(counts.map((entry) => [entry._id.toString(), entry.count]));
    return roles.map((role) => toRoleData(role, countByRole.get(role._id.toString()) ?? 0));
  }

  async create(tenantId: string, dto: CreateRoleRequest): Promise<RoleData> {
    try {
      const role = await this.roleModel.create({ tenantId, name: dto.name, permissions: dedupe(dto.permissions) });
      return toRoleData(role, 0);
    } catch (error) {
      throw mapDuplicate(error, dto.name);
    }
  }

  async update(tenantId: string, roleId: string, dto: UpdateRoleRequest): Promise<{ before: Record<string, unknown>; after: RoleData }> {
    const role = await this.findOrThrow(tenantId, roleId);
    const before = { name: role.name, permissions: [...role.permissions] };
    const nextPermissions = dto.permissions !== undefined ? dedupe(dto.permissions) : role.permissions;

    // Lock-out guard: a tenant must always keep at least one ACTIVE user who can administer it,
    // otherwise nobody could ever reassign roles again (short of a platform-support intervention).
    if (role.permissions.includes(ADMIN_EDIT) && !nextPermissions.includes(ADMIN_EDIT)) {
      await this.assertAnotherActiveAdminRemains(tenantId, role._id);
    }

    if (dto.name !== undefined) role.name = dto.name;
    role.permissions = nextPermissions;
    try {
      await role.save();
    } catch (error) {
      throw mapDuplicate(error, dto.name ?? role.name);
    }

    const userCount = await this.userModel.countDocuments({ tenantId, roleId: role._id });
    return { before, after: toRoleData(role, userCount) };
  }

  async findOrThrow(tenantId: string, roleId: string): Promise<RoleDocument> {
    const role = Types.ObjectId.isValid(roleId) ? await this.roleModel.findOne({ _id: roleId, tenantId }) : null;
    if (!role) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Role not found.', HttpStatus.NOT_FOUND);
    }
    return role;
  }

  private async assertAnotherActiveAdminRemains(tenantId: string, changingRoleId: Types.ObjectId): Promise<void> {
    const otherAdminRoles = await this.roleModel.find({ tenantId, _id: { $ne: changingRoleId }, permissions: ADMIN_EDIT }, { _id: 1 });
    const activeAdmins = otherAdminRoles.length
      ? await this.userModel.countDocuments({ tenantId, isActive: true, roleId: { $in: otherAdminRoles.map((r) => r._id) } })
      : 0;
    if (activeAdmins === 0) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `At least one active user must keep the "${ADMIN_EDIT}" permission — removing it from this role would leave nobody able to administer the tenant.`,
        HttpStatus.BAD_REQUEST,
      );
    }
  }
}

function dedupe(permissions: PermissionKey[]): PermissionKey[] {
  return [...new Set(permissions)].sort();
}

function mapDuplicate(error: unknown, name: string): unknown {
  if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === MONGO_DUPLICATE_KEY) {
    return new AppException(ErrorCode.CONFLICT, `A role named "${name}" already exists.`, HttpStatus.CONFLICT);
  }
  return error;
}

function toRoleData(role: RoleDocument, userCount: number): RoleData {
  return { id: role._id.toString(), name: role.name, permissions: [...role.permissions], userCount };
}
