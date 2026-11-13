import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { AuditAction, ErrorCode, type SigningPinStatusData } from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { Model } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import { AuditService } from '../audit/audit.service';
import { defaultSignatureCredentialType } from '../esign/config/esign.config';
import { Tenant, TenantDocument } from '../tenant/schemas/tenant.schema';
import { resolveSignatureCredentialType } from '../tenant/tenant-settings.util';
import { ReauthenticationService } from './reauthentication.service';
import { User, UserDocument } from './schemas/user.schema';

const PIN_BCRYPT_ROUNDS = 10;

export interface SigningPinActor {
  userId: string;
  fullName: string;
}

// PLT-3 (SPEC.md §5.2 "password or PIN re-entry (configurable per tenant)"). Each user sets their
// own 6-digit PIN after re-entering their password; only a bcrypt hash is stored. The PIN never
// appears in an audit event, log or response — only the fact and time it was set or reset.
@Injectable()
export class SigningPinService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Tenant.name) private readonly tenantModel: Model<TenantDocument>,
    private readonly reauthenticationService: ReauthenticationService,
    private readonly auditService: AuditService,
  ) {}

  async status(tenantId: string, userId: string): Promise<SigningPinStatusData> {
    const [user, tenant] = await Promise.all([this.findUserOrThrow(tenantId, userId), this.tenantModel.findById(tenantId)]);
    return {
      isSet: user.pinSetAt !== null,
      setAt: user.pinSetAt ? user.pinSetAt.toISOString() : null,
      signatureCredential: resolveSignatureCredentialType(tenant, defaultSignatureCredentialType()),
    };
  }

  // The new PIN is already validated (6 digits, not trivial) at the edge by signingPinSchema.
  async setOwnPin(tenantId: string, actor: SigningPinActor, currentPassword: string, pin: string): Promise<SigningPinStatusData> {
    await this.reauthenticationService.verify(tenantId, actor.userId, currentPassword, 'pin_setup');
    const user = await this.findUserOrThrow(tenantId, actor.userId);
    const before = { pinSetAt: user.pinSetAt ? user.pinSetAt.toISOString() : null };
    user.pinHash = await bcrypt.hash(pin, PIN_BCRYPT_ROUNDS);
    user.pinSetAt = new Date();
    await user.save();
    await this.auditService.record({
      tenantId,
      actor,
      entityType: 'User',
      entityId: actor.userId,
      action: AuditAction.SIGNING_PIN_SET,
      before,
      after: { pinSetAt: user.pinSetAt.toISOString() },
      reason: before.pinSetAt ? 'Signing PIN changed by the user.' : 'Signing PIN set by the user.',
    });
    return this.status(tenantId, actor.userId);
  }

  private async findUserOrThrow(tenantId: string, userId: string): Promise<UserDocument> {
    const user = await this.userModel.findOne({ _id: userId, tenantId });
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    }
    return user;
  }
}
