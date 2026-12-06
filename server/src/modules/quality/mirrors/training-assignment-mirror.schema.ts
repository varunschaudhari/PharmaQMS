import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type TrainingAssignmentMirrorDocument = HydratedDocument<TrainingAssignmentMirror>;

// CHG-7 / CAPA-6: the Quality module's local, read-only copy of training assignments, kept from
// TRAINING_ASSIGNMENT_CHANGED_EVENT (Quality never queries the Training module's schema). The
// Training module owns the assignments and their audit trail; this is overwritten by each event.
@Schema({ collection: 'qualityTrainingAssignments', timestamps: true })
export class TrainingAssignmentMirror {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  tenantId!: Types.ObjectId;

  @Prop({ type: String, required: true })
  assignmentId!: string;

  @Prop({ type: String, required: true })
  userId!: string;

  @Prop({ type: String, required: true })
  documentId!: string;

  @Prop({ type: String, required: true })
  versionId!: string;

  @Prop({ type: String, required: true })
  status!: string;

  @Prop({ type: Date, required: true })
  assignedAt!: Date;

  @Prop({ type: Date, default: null })
  completedAt!: Date | null;
}

export const TrainingAssignmentMirrorSchema = SchemaFactory.createForClass(TrainingAssignmentMirror);

// Iron Rule 5: every compound index starts with tenantId.
TrainingAssignmentMirrorSchema.index({ tenantId: 1, assignmentId: 1 }, { unique: true });
TrainingAssignmentMirrorSchema.index({ tenantId: 1, versionId: 1, userId: 1 });
