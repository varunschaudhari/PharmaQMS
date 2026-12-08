import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type AuthSessionDocument = HydratedDocument<AuthSession>;

export type SessionEndReason = 'logout' | 'idle_timeout' | 'account_locked' | 'account_inactive' | 'password_changed';

// PLT-1 (SPEC.md §5.3 "session timeout configurable (shorter on shared devices)" + §7.3 "session
// persists on registered devices"): one document per signed-in session, so idle logout / idle lock
// is enforced by the SERVER on every request, not just by the browser. The idle limits are captured
// from the tenant settings at login/refresh, so enforcement needs no extra tenant lookup per request.
@Schema({ collection: 'authSessions', timestamps: true })
export class AuthSession {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  tenantId!: Types.ObjectId;

  @Prop({ type: String, required: true })
  sessionId!: string;

  @Prop({ type: String, required: true })
  userId!: string;

  @Prop({ type: Boolean, required: true })
  remembered!: boolean;

  @Prop({ type: Number, required: true })
  idleLogoutMinutes!: number;

  @Prop({ type: Number, required: true })
  idleLockMinutes!: number;

  @Prop({ type: Date, required: true })
  lastActivityAt!: Date;

  @Prop({ type: Date, default: null })
  lockedAt!: Date | null;

  @Prop({ type: Date, default: null })
  endedAt!: Date | null;

  @Prop({ type: String, default: null })
  endReason!: SessionEndReason | null;
}

export const AuthSessionSchema = SchemaFactory.createForClass(AuthSession);

// Iron Rule 5: every compound index starts with tenantId.
AuthSessionSchema.index({ tenantId: 1, sessionId: 1 }, { unique: true });
AuthSessionSchema.index({ tenantId: 1, userId: 1 });
