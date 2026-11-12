import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type ExternalTrainingRecordDocument = HydratedDocument<ExternalTrainingRecord>;

// TRN-7: a classroom/external training event (induction, external GMP training) manually entered
// by QA/training admin, never tied to a document/version (unlike TrainingAssignment). Regulated
// entity: no hard delete, no edit after creation (Iron Rule 3) — the certificate is required at
// creation time rather than attachable later (unlike EQP-8's qualification protocol/report split),
// since the person doing this manual entry already holds the physical/scanned certificate.
@Schema({ collection: 'externalTrainingRecords', timestamps: true })
export class ExternalTrainingRecord {
  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  tenantId!: Types.ObjectId;

  @Prop({ type: String, required: true })
  userId!: string;

  @Prop({ required: true, trim: true })
  title!: string;

  @Prop({ required: true, trim: true })
  trainingProvider!: string;

  @Prop({ type: Date, required: true })
  trainingDate!: Date;

  @Prop({ required: true })
  certificateFileKey!: string;

  @Prop({ required: true })
  certificateFileName!: string;

  @Prop({ required: true })
  certificateContentType!: string;

  @Prop({ type: String, default: null })
  notes!: string | null;

  @Prop({ type: String, required: true })
  recordedByUserId!: string;
}

export const ExternalTrainingRecordSchema = SchemaFactory.createForClass(ExternalTrainingRecord);

ExternalTrainingRecordSchema.index({ tenantId: 1, userId: 1, trainingDate: -1 });
