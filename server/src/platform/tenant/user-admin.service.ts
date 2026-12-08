import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import {
  ErrorCode,
  USER_ROLE_ASSIGNED_EVENT,
  buildPasswordComplexitySchema,
  type PaginationMeta,
  type RoleSummary,
  type UserAdminData,
  type UserRoleAssignedEvent,
} from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import { AuthService } from '../auth/auth.service';
import { authConfig } from '../auth/config/auth.config';
import { Role, RoleDocument } from '../auth/schemas/role.schema';
import { User, UserDocument } from '../auth/schemas/user.schema';
import { ADMIN_EDIT, assertActiveAdminRemains } from './admin-continuity.util';

export interface CreateUserInput {
  tenantId: string;
  email: string;
  fullName: string;
  password: string;
  roleId: string;
  departmentId?: string;
  whatsappPhoneNumber?: string | null;
  whatsappOptIn?: boolean;
  // PLT-1 (SPEC.md §5.3): the administrator chose this password, so by default the user must replace
  // it at their first sign-in. Only the development seed's fixed demo accounts pass false.
  temporaryPassword?: boolean;
}

export interface UpdateUserInput {
  fullName?: string;
  roleId?: string;
  departmentId?: string | null;
  isActive?: boolean;
  // PLT-6-WA: audited via the same generic before/after diff as every other field here.
  whatsappPhoneNumber?: string | null;
  whatsappOptIn?: boolean;
}

// The administrator making a change, as SessionActivityGuard re-read them for this request.
export interface AdminActor {
  userId: string;
  isPlatformAdmin: boolean;
}

// PLT-8 (SPEC.md §5.3): a platform administrator's account can reach every site. A site
// administrator (admin:edit in one tenant) must not be able to take it over — by setting its
// password, clearing its signing PIN, or changing its role, status or details — so only another
// platform administrator may manage it.
function assertMayManage(actor: AdminActor, target: UserDocument): void {
  if (target.isPlatformAdmin && !actor.isPlatformAdmin) {
    throw new AppException(
      ErrorCode.PERMISSION_DENIED,
      'This is a platform support account. Only platform support can change it.',
      HttpStatus.FORBIDDEN,
    );
  }
}

@Injectable()
export class UserAdminService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Role.name) private readonly roleModel: Model<RoleDocument>,
    @Inject(authConfig.KEY) private readonly config: ConfigType<typeof authConfig>,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async createUser(input: CreateUserInput): Promise<UserAdminData> {
    const role = await this.roleModel.findOne({ _id: input.roleId, tenantId: input.tenantId });
    if (!role) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Role not found.', HttpStatus.NOT_FOUND);
    }

    const existing = await this.userModel.findOne({ tenantId: input.tenantId, email: input.email.toLowerCase() });
    if (existing) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'A user with that email already exists.', HttpStatus.BAD_REQUEST);
    }

    const complexity = buildPasswordComplexitySchema(this.config.passwordPolicy).safeParse(input.password);
    if (!complexity.success) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        complexity.error.issues.map((issue) => issue.message).join('; '),
        HttpStatus.BAD_REQUEST,
      );
    }

    const passwordHash = await AuthService.hashPassword(input.password);
    const doc = await this.userModel.create({
      tenantId: input.tenantId,
      email: input.email.toLowerCase(),
      fullName: input.fullName,
      passwordHash,
      roleId: input.roleId,
      departmentId: input.departmentId ?? null,
      whatsappPhoneNumber: input.whatsappPhoneNumber ?? null,
      whatsappOptIn: input.whatsappOptIn ?? false,
      mustChangePassword: input.temporaryPassword ?? true,
    });

    // TRN-1: "adding a user to a role auto-generates their pending training items."
    this.emitRoleAssigned(input.tenantId, doc);

    return toUserAdminData(doc);
  }

  // PLT-1 (SPEC.md §5.3): an administrator sets a temporary password (forgotten, or possibly known to
  // someone else). The user must replace it at their next sign-in; their current sessions end (the
  // password changed after they began) and any lockout is cleared. Never for one's own account —
  // that is what Change password is for. The hash is never read back or audited.
  async resetPassword(
    tenantId: string,
    actor: AdminActor,
    userId: string,
    temporaryPassword: string,
  ): Promise<{ before: Record<string, unknown>; after: Record<string, unknown>; user: UserAdminData }> {
    if (userId === actor.userId) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Use Change password for your own account.', HttpStatus.BAD_REQUEST);
    }
    const user = await this.userModel.findOne({ _id: userId, tenantId });
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    }
    assertMayManage(actor, user);
    const complexity = buildPasswordComplexitySchema(this.config.passwordPolicy).safeParse(temporaryPassword);
    if (!complexity.success) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, complexity.error.issues.map((issue) => issue.message).join('; '), HttpStatus.BAD_REQUEST);
    }
    const before = {
      passwordChangedAt: user.passwordChangedAt.toISOString(),
      mustChangePassword: user.mustChangePassword,
      failedLoginAttempts: user.failedLoginAttempts,
      lockedUntil: user.lockedUntil ? user.lockedUntil.toISOString() : null,
    };
    user.passwordHash = await AuthService.hashPassword(temporaryPassword);
    user.passwordChangedAt = new Date();
    user.mustChangePassword = true;
    user.failedLoginAttempts = 0;
    user.lockedUntil = null;
    user.tokenVersion += 1;
    await user.save();
    const after = { passwordChangedAt: user.passwordChangedAt.toISOString(), mustChangePassword: true, failedLoginAttempts: 0, lockedUntil: null };
    return { before, after, user: toUserAdminData(user) };
  }

  // PLT-3 (SPEC.md §5.2): an admin clears a user's signing PIN (forgotten, or suspected known to
  // someone else). The user must set a new one — after re-entering their password — before they can
  // sign again. The PIN hash itself is never read back or audited, only that it was cleared.
  async resetSigningPin(tenantId: string, actor: AdminActor, userId: string): Promise<{ before: Record<string, unknown>; after: UserAdminData }> {
    const user = await this.userModel.findOne({ _id: userId, tenantId });
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    }
    assertMayManage(actor, user);
    const before = { pinSetAt: user.pinSetAt ? user.pinSetAt.toISOString() : null };
    user.pinHash = null;
    user.pinSetAt = null;
    await user.save();
    return { before, after: toUserAdminData(user) };
  }

  // PLT-1 / PLT-8 (SPEC.md §5.3): deactivating the last active administrator, or moving them to a
  // role without admin:edit, would leave the tenant with nobody able to administer it — refused.
  private async assertAdminContinuity(tenantId: string, user: UserDocument, input: UpdateUserInput): Promise<void> {
    if (!user.isActive) return; // an inactive user isn't administering anything today
    const currentRole = await this.roleModel.findOne({ _id: user.roleId, tenantId });
    if (!currentRole?.permissions.includes(ADMIN_EDIT)) return;

    let losesAdmin = input.isActive === false;
    if (!losesAdmin && input.roleId !== undefined && input.roleId !== user.roleId.toString()) {
      const nextRole = await this.roleModel.findOne({ _id: input.roleId, tenantId });
      losesAdmin = Boolean(nextRole) && !nextRole?.permissions.includes(ADMIN_EDIT);
    }
    if (losesAdmin) {
      await assertActiveAdminRemains(this.roleModel, this.userModel, tenantId, { userId: user._id });
    }
  }

  async updateUser(
    tenantId: string,
    actor: AdminActor,
    userId: string,
    input: UpdateUserInput,
  ): Promise<{ before: Record<string, unknown>; after: UserAdminData }> {
    const user = await this.userModel.findOne({ _id: userId, tenantId });
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    }
    assertMayManage(actor, user);
    const before = userSnapshot(user);
    const previousRoleId = user.roleId.toString();
    await this.assertAdminContinuity(tenantId, user, input);
    const previousDepartmentId = user.departmentId ? user.departmentId.toString() : null;

    if (input.fullName !== undefined) user.fullName = input.fullName;
    if (input.roleId !== undefined) {
      const role = await this.roleModel.findOne({ _id: input.roleId, tenantId });
      if (!role) {
        throw new AppException(ErrorCode.NOT_FOUND, 'Role not found.', HttpStatus.NOT_FOUND);
      }
      user.roleId = role._id;
    }
    if (input.departmentId !== undefined) {
      user.departmentId = input.departmentId as unknown as UserDocument['departmentId'];
    }
    // Iron Rule 3: no hard delete — deactivating a user is via isActive, never removal.
    if (input.isActive !== undefined) {
      user.isActive = input.isActive;
      if (!input.isActive) {
        // Deactivating a user must also invalidate any outstanding refresh tokens.
        user.tokenVersion += 1;
      }
    }
    if (input.whatsappPhoneNumber !== undefined) user.whatsappPhoneNumber = input.whatsappPhoneNumber;
    if (input.whatsappOptIn !== undefined) user.whatsappOptIn = input.whatsappOptIn;
    await user.save();

    // TRN-1: retrigger the training-assignment sync only when the role/department actually
    // changed — a plain rename or reactivation shouldn't re-scan every document's distribution.
    const roleOrDepartmentChanged =
      user.roleId.toString() !== previousRoleId ||
      (user.departmentId ? user.departmentId.toString() : null) !== previousDepartmentId;
    if (roleOrDepartmentChanged) {
      this.emitRoleAssigned(tenantId, user);
    }

    return { before, after: toUserAdminData(user) };
  }

  private emitRoleAssigned(tenantId: string, user: UserDocument): void {
    const event: UserRoleAssignedEvent = {
      tenantId,
      userId: user._id.toString(),
      roleId: user.roleId.toString(),
      departmentId: user.departmentId ? user.departmentId.toString() : null,
    };
    this.eventEmitter.emit(USER_ROLE_ASSIGNED_EVENT, event);
  }

  async listUsers(
    tenantId: string,
    page: number,
    limit: number,
  ): Promise<{ items: UserAdminData[]; meta: PaginationMeta }> {
    const filter = { tenantId };
    const [docs, total] = await Promise.all([
      this.userModel
        .find(filter)
        .sort({ fullName: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.userModel.countDocuments(filter),
    ]);
    return { items: docs.map(toUserAdminData), meta: { page, limit, total } };
  }

  async listRoles(tenantId: string): Promise<RoleSummary[]> {
    const docs = await this.roleModel.find({ tenantId }).sort({ name: 1 }).lean();
    return docs.map((doc) => ({ id: String(doc._id), name: doc.name }));
  }
}

function userSnapshot(user: UserDocument): Record<string, unknown> {
  return {
    fullName: user.fullName,
    roleId: user.roleId.toString(),
    departmentId: user.departmentId ? user.departmentId.toString() : null,
    isActive: user.isActive,
    whatsappPhoneNumber: user.whatsappPhoneNumber,
    whatsappOptIn: user.whatsappOptIn,
  };
}

function toUserAdminData(doc: {
  _id: unknown;
  tenantId: unknown;
  email: string;
  fullName: string;
  roleId: unknown;
  departmentId: unknown;
  isActive: boolean;
  isPlatformAdmin: boolean;
  whatsappPhoneNumber: string | null;
  whatsappOptIn: boolean;
  pinSetAt?: Date | null;
}): UserAdminData {
  return {
    id: String(doc._id),
    tenantId: String(doc.tenantId),
    email: doc.email,
    fullName: doc.fullName,
    roleId: String(doc.roleId),
    departmentId: doc.departmentId ? String(doc.departmentId) : null,
    isActive: doc.isActive,
    isPlatformAdmin: doc.isPlatformAdmin,
    whatsappPhoneNumber: doc.whatsappPhoneNumber,
    whatsappOptIn: doc.whatsappOptIn,
    hasSigningPin: Boolean(doc.pinSetAt),
  };
}
