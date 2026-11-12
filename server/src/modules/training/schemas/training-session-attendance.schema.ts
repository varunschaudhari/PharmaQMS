import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type TrainingSessionAttendanceDocument = HydratedDocument<TrainingSessionAttendance>;

// TRN-8: one attendee's check-in for one session — immutable once created (Iron Rule 3). No
// userFullName snapshot here (unlike TrainingAssignment's docNumber/title denormalization): the
// service looks it up in a single batched User query when building the read model, same
// "batch across a list rather than one lookup per row" precedent as
// TrainingService.attachAssessmentSummaries().
@Schema({ collection: 'trainingSessionAttendances', timestamps: true })
export class TrainingSessionAttendance {
  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  tenantId!: Types.ObjectId;

  @Prop({ type: String, required: true })
  sessionId!: string;

  @Prop({ type: String, required: true })
  userId!: string;

  @Prop({ type: Date, required: true })
  checkedInAt!: Date;
}

export const TrainingSessionAttendanceSchema = SchemaFactory.createForClass(TrainingSessionAttendance);

TrainingSessionAttendanceSchema.index({ tenantId: 1, sessionId: 1 });
// At most one check-in per (tenant, session, user) — the atomic guard that makes a re-scan a
// harmless no-op rather than a duplicate row.
TrainingSessionAttendanceSchema.index({ tenantId: 1, sessionId: 1, userId: 1 }, { unique: true });
