import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type TrainingSessionDocument = HydratedDocument<TrainingSession>;

// TRN-8: a scheduled trainer-led session (SPEC.md §7.2) — PLT-5 numbered and PLT-7 QR-minted at
// creation, same "master entity, scannable from birth" precedent as Room/Equipment. No status
// field (see TrainingSessionData's header comment in packages/shared) — metadata is immutable
// once created (Iron Rule 3); only its attendance accumulates over time.
@Schema({ collection: 'trainingSessions', timestamps: true })
export class TrainingSession {
  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  tenantId!: Types.ObjectId;

  @Prop({ required: true, trim: true })
  sessionCode!: string;

  @Prop({ required: true, trim: true })
  title!: string;

  @Prop({ required: true, trim: true })
  trainerName!: string;

  @Prop({ type: Date, required: true })
  scheduledAt!: Date;

  @Prop({ type: String, default: null })
  location!: string | null;

  @Prop({ type: String, required: true })
  createdByUserId!: string;
}

export const TrainingSessionSchema = SchemaFactory.createForClass(TrainingSession);

TrainingSessionSchema.index({ tenantId: 1, scheduledAt: -1 });
TrainingSessionSchema.index({ tenantId: 1, sessionCode: 1 }, { unique: true });
